use std::net::SocketAddr;

use axum::{
    Json,
    extract::{ConnectInfo, State},
    http::StatusCode,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use mongodb::{
    Collection,
    bson::{DateTime, doc},
    error::{Error, ErrorKind, WriteFailure},
    options::ReturnDocument,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

type Cells = Collection<Cell>;
const LIMIT: i32 = 10;
const COOLDOWN_MS: i64 = 15 * 60 * 1000;

pub fn database_error(error: Error) -> StatusCode {
    if std::env::var_os("AMBROXAN_LOG_ERRORS").is_some() {
        // Never log request bodies, identifiers, addresses or database connection strings.
        eprintln!(
            "MongoDB operation failed ({:?})",
            std::mem::discriminant(&*error.kind)
        );
    }
    StatusCode::SERVICE_UNAVAILABLE
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Payload {
    iv: String,
    data: String,
}

impl Payload {
    fn validate(&self) -> Result<(), StatusCode> {
        if STANDARD.decode(&self.iv).is_ok_and(|v| v.len() == 12)
            && STANDARD.decode(&self.data).is_ok_and(|v| v.len() > 16)
        {
            Ok(())
        } else {
            Err(StatusCode::BAD_REQUEST)
        }
    }
}

#[derive(Deserialize, Serialize)]
pub struct Cell {
    #[serde(rename = "_id")]
    id: String,
    // Documents written before public IP binding have no such field.
    #[serde(default)]
    ip_bound: bool,
    kem: String,
    payload: Payload,
    revision: i64,
    sequence: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewCell {
    id: String,
    ip_bound: bool,
    kem: String,
    payload: Payload,
}

pub(crate) fn check_id(id: &str) -> Result<(), StatusCode> {
    if id.len() == 64
        && id
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        Ok(())
    } else {
        Err(StatusCode::BAD_REQUEST)
    }
}

fn check_kem(kem: &str) -> Result<(), StatusCode> {
    if STANDARD.decode(kem).is_ok_and(|v| v.len() == 1088) {
        Ok(())
    } else {
        Err(StatusCode::BAD_REQUEST)
    }
}

pub async fn create(
    State(cells): State<Cells>,
    Json(new): Json<NewCell>,
) -> Result<StatusCode, StatusCode> {
    check_id(&new.id)?;
    new.payload.validate()?;
    check_kem(&new.kem)?;
    if !new.ip_bound {
        return Err(StatusCode::BAD_REQUEST);
    }
    let cell = Cell {
        id: new.id,
        ip_bound: true,
        kem: new.kem,
        payload: new.payload,
        revision: 1,
        sequence: 0,
    };
    match cells.insert_one(cell).await {
        Ok(_) => Ok(StatusCode::CREATED),
        Err(e) => match e.kind.as_ref() {
            ErrorKind::Write(WriteFailure::WriteError(w)) if w.code == 11000 => {
                Err(StatusCode::CONFLICT)
            }
            _ => Err(database_error(e)),
        },
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Context {
    id: String,
}

// This is the TCP peer (possibly a proxy). The browser also binds its public IP.
fn network(id: &str, peer: SocketAddr) -> String {
    hex::encode(Sha256::digest(format!(
        "ambroxan/network/{id}/{}",
        peer.ip()
    )))
}

pub async fn context(
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    Json(request): Json<Context>,
) -> Result<Json<String>, StatusCode> {
    check_id(&request.id)?;
    Ok(Json(network(&request.id, peer)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Attempt {
    id: String,
    actor: String,
    device: String,
}

#[derive(Serialize)]
pub struct Envelope {
    network: String,
    ip_bound: bool,
    kem: String,
    payload: Payload,
    revision: i64,
    sequence: i64,
}

pub async fn open(
    State(cells): State<Cells>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    Json(request): Json<Attempt>,
) -> Result<Json<Envelope>, StatusCode> {
    check_id(&request.id)?;
    check_id(&request.actor)?;
    check_id(&request.device)?;

    // Reserve the attempt and return the ciphertext in ONE atomic document operation.
    // Caller-controlled labels never select a different counter.
    let now = DateTime::now();
    let until = DateTime::from_millis(now.timestamp_millis() + COOLDOWN_MS);
    let cell = cells
        .find_one_and_update(
            doc! {"_id": &request.id, "$or": [
                {"attempts": {"$exists": false}},
                {"attempts": {"$lt": LIMIT}},
                {"until": {"$lte": now}}
            ]},
            vec![
                doc! {"$set": {
                    "attempts": {"$cond": [
                        {"$gt": ["$until", now]}, {"$add": ["$attempts", 1]}, 1
                    ]},
                    "sequence": {"$add": ["$sequence", 1]},
                    "until": until
                }},
                doc! {"$set": {"ban": {"$cond": [
                    {"$eq": ["$attempts", LIMIT]},
                    {"ip": peer.ip().to_string(), "actor": request.actor, "device": request.device},
                    "$$REMOVE"
                ]}}},
            ],
        )
        .return_document(ReturnDocument::After)
        .await
        .map_err(database_error)?;

    let Some(cell) = cell else {
        if cells
            .count_documents(doc! {"_id": request.id})
            .await
            .map_err(database_error)?
            == 0
        {
            return Err(StatusCode::NOT_FOUND);
        }
        return Err(StatusCode::TOO_MANY_REQUESTS);
    };
    Ok(Json(Envelope {
        network: network(&cell.id, peer),
        ip_bound: cell.ip_bound,
        kem: cell.kem,
        payload: cell.payload,
        revision: cell.revision,
        sequence: cell.sequence,
    }))
}

// The ID commits to a random receipt inside the encrypted payload. It has no
// password-derived component. Possession authorizes writes and acknowledgments.
fn receipt_id(receipt: &str) -> Result<String, StatusCode> {
    check_id(receipt)?;
    Ok(hex::encode(Sha256::digest(receipt.as_bytes())))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Confirmation {
    receipt: String,
    sequence: i64,
}

pub async fn confirm(
    State(cells): State<Cells>,
    Json(request): Json<Confirmation>,
) -> Result<StatusCode, StatusCode> {
    // An out-of-order confirmation cannot erase a newer failed attempt.
    cells
        .update_one(
            doc! {"_id": receipt_id(&request.receipt)?, "sequence": request.sequence},
            clear_attempts(),
        )
        .await
        .map_err(database_error)?;
    Ok(StatusCode::NO_CONTENT)
}

fn clear_attempts() -> mongodb::bson::Document {
    doc! {"$unset": {"attempts": "", "until": "", "ban": ""}}
}

pub async fn expire(cells: &Cells) -> Result<(), Error> {
    cells
        .update_many(doc! {"until": {"$lte": DateTime::now()}}, clear_attempts())
        .await?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Edit {
    receipt: String,
    revision: i64,
    payload: Payload,
    kem: Option<String>,
}

pub async fn update(
    State(cells): State<Cells>,
    Json(edit): Json<Edit>,
) -> Result<StatusCode, StatusCode> {
    edit.payload.validate()?;
    let mut filter = doc! {"_id": receipt_id(&edit.receipt)?, "revision": edit.revision};
    let mut changes = doc! {"payload": {"iv": edit.payload.iv, "data": edit.payload.data}};
    // Only an unbound record can replace its encapsulation. Commit it together
    // with the new ciphertext so concurrent readers never see a mixed pair.
    if let Some(kem) = edit.kem {
        check_kem(&kem)?;
        filter.insert("ip_bound", doc! {"$ne": true});
        changes.insert("kem", kem);
        changes.insert("ip_bound", true);
    } else {
        filter.insert("ip_bound", true);
    }
    let updated = cells
        .update_one(filter, doc! {"$set": changes, "$inc": {"revision": 1}})
        .await
        .map_err(database_error)?;
    if updated.matched_count == 0 {
        return Err(StatusCode::CONFLICT);
    }
    Ok(StatusCode::NO_CONTENT)
}
