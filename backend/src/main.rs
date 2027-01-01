mod cells;
mod sharing;

use std::{env, net::SocketAddr, time::Duration};

use axum::{Router, extract::DefaultBodyLimit, http::HeaderValue, routing::post};
use mongodb::{Client, IndexModel, bson::doc, options::IndexOptions};
use tower_http::{services::ServeDir, set_header::SetResponseHeaderLayer};

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let uri = env::var("MONGO_URI").unwrap_or_else(|_| "mongodb://127.0.0.1:27017".into());
    let client = Client::with_uri_str(uri).await?;
    let db = client.database("ambroxan");
    let cells = db.collection::<cells::Cell>("cells");
    cells
        .create_index(
            IndexModel::builder()
                .keys(doc! {"until": 1})
                .options(IndexOptions::builder().sparse(true).build())
                .build(),
        )
        .await?;

    // TTL indexes would delete the entire record, including the user's ciphertext.
    let cleanup = cells.clone();
    tokio::spawn(async move {
        let mut timer = tokio::time::interval(Duration::from_secs(60));
        loop {
            timer.tick().await;
            if let Err(error) = cells::expire(&cleanup).await {
                cells::database_error(error);
            }
        }
    });

    let headers = |name: &'static str, value: &'static str| {
        SetResponseHeaderLayer::overriding(
            axum::http::HeaderName::from_static(name),
            HeaderValue::from_static(value),
        )
    };
    let app = Router::new()
        .route("/api/context", post(cells::context))
        .route("/api/cells", post(cells::create))
        .route("/api/open", post(cells::open))
        .route("/api/confirm", post(cells::confirm))
        .route("/api/update", post(cells::update))
        .fallback_service(ServeDir::new(env::var("STATIC_DIR").unwrap_or_else(|_| "../frontend/dist".into())))
        .layer(DefaultBodyLimit::max(12 * 1024 * 1024))
        .layer(headers("cache-control", "no-store"))
        .layer(headers("x-content-type-options", "nosniff"))
        .layer(headers("permissions-policy", "geolocation=()"))
        .layer(headers("content-security-policy", "default-src 'self'; connect-src 'self' https://api64.ipify.org; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"))
        .with_state(cells)
        .merge(sharing::routes());

    let addr = env::var("LISTEN").unwrap_or_else(|_| "127.0.0.1:8080".into());
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    println!("Ambroxan listening on {addr}");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await?;
    Ok(())
}
