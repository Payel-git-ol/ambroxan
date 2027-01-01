// A live relay only. Each guest has a private route to the owner, never to
// other guests. Application payloads are encrypted by the two browsers.
use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use axum::{
    Router,
    extract::{
        Path, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    response::Response,
    routing::get,
};
use tokio::sync::mpsc::{self, Sender};

type Hub = Arc<Mutex<HashMap<String, Room>>>;

struct Room {
    owner: Sender<String>,
    guests: HashMap<u64, Sender<String>>,
}

static NEXT_GUEST: AtomicU64 = AtomicU64::new(1);

pub fn routes() -> Router {
    Router::new()
        .route("/api/sharing/{room}/{role}", get(connect))
        .with_state(Hub::default())
}

async fn connect(
    State(hub): State<Hub>,
    Path((room, role)): Path<(String, String)>,
    ws: WebSocketUpgrade,
) -> Result<Response, axum::http::StatusCode> {
    crate::cells::check_id(&room)?;
    let guest = match role.as_str() {
        "owner" => None,
        "guest" => Some(NEXT_GUEST.fetch_add(1, Ordering::Relaxed)),
        _ => return Err(axum::http::StatusCode::BAD_REQUEST),
    };
    let limit = if guest.is_some() {
        16 * 1024
    } else {
        16 * 1024 * 1024
    };
    Ok(ws
        .max_message_size(limit)
        .max_frame_size(limit)
        .on_upgrade(move |socket| relay(socket, hub, room, guest)))
}

async fn relay(mut socket: WebSocket, hub: Hub, id: String, guest: Option<u64>) {
    let (tx, mut inbox) = mpsc::channel(8);
    {
        let mut rooms = hub.lock().unwrap();
        if let Some(peer) = guest {
            let Some(room) = rooms.get_mut(&id) else {
                return;
            };
            if room.owner.try_send(format!("{peer}:join")).is_err() {
                return;
            }
            room.guests.insert(peer, tx);
        } else {
            if rooms.contains_key(&id) {
                return;
            }
            tx.try_send("ready".into()).unwrap();
            rooms.insert(
                id.clone(),
                Room {
                    owner: tx,
                    guests: HashMap::new(),
                },
            );
        }
    }

    // Keep idle invitations alive through proxies and remove abandoned routes.
    let mut heartbeat = tokio::time::interval(Duration::from_secs(25));
    heartbeat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    heartbeat.tick().await;
    let mut awaiting_pong = false;
    loop {
        tokio::select! {
            _ = heartbeat.tick() => {
                if awaiting_pong || socket.send(Message::Ping(Default::default())).await.is_err() { break }
                awaiting_pong = true;
            }
            message = inbox.recv() => {
                let Some(text) = message else { break };
                if socket.send(Message::Text(text.into())).await.is_err() { break }
            }
            message = socket.recv() => {
                let text = match message {
                    Some(Ok(Message::Text(text))) => text,
                    Some(Ok(Message::Pong(_))) => {
                        awaiting_pong = false;
                        continue;
                    }
                    Some(Ok(Message::Ping(_))) => continue,
                    _ => break,
                };
                let mut rooms = hub.lock().unwrap();
                let Some(room) = rooms.get_mut(&id) else { break };
                if let Some(peer) = guest {
                    // The relay adds the routing prefix. Guests cannot forge control frames.
                    if !room.guests.contains_key(&peer) || !text.starts_with('{')
                        || room.owner.try_send(format!("{peer}:{text}")).is_err() { break }
                } else {
                    let Some((peer, body)) = text.split_once(':') else { break };
                    let Ok(peer) = peer.parse::<u64>() else { break };
                    if let Some(target) = room.guests.get(&peer)
                        && (body == "close" || target.try_send(body.to_owned()).is_err()) {
                            room.guests.remove(&peer);
                        }
                }
            }
        }
    }

    let mut rooms = hub.lock().unwrap();
    if let Some(peer) = guest {
        if let Some(room) = rooms.get_mut(&id)
            && room.guests.remove(&peer).is_some()
        {
            let _ = room.owner.try_send(format!("{peer}:left"));
        }
    } else {
        // Dropping all senders also closes the guest sockets.
        rooms.remove(&id);
    }
}
