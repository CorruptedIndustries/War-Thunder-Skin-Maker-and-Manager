//! The app's engine. `api::Api::call` is the single entry point used by both the desktop shell and the dev server.
/// What people see. Folders, files and settings made under the first name, Hangar, keep it, so nothing anybody made is lost.
pub const NAME: &str = "War Thunder Skin Maker and Manager";

pub mod api;
pub mod catalog;
pub mod chosen;
pub mod compact;
pub mod export;
pub mod game;
pub mod hangar;
pub mod live;
pub mod looks;
pub mod mesh;
pub mod noise;
pub mod pictures;
pub mod projects;
pub mod skins;
pub mod textblk;
pub mod textures;
pub mod things;
pub mod ground;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    /// Something the person can act on; shown as is.
    #[error("{0}")]
    User(String),
    #[error("Game file: {0}")]
    Dagor(#[from] dagor::Error),
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Json(#[from] serde_json::Error),
    #[error("WT Live: {0}")]
    Net(String),
    #[error("Image: {0}")]
    Image(#[from] image::ImageError),
}
pub type Result<T> = std::result::Result<T, Error>;

pub(crate) fn user<T>(m: impl Into<String>) -> Result<T> {
    Err(Error::User(m.into()))
}
