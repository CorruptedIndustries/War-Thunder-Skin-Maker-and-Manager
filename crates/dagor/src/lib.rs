//! Read-only parsers for the resource files of games built on Dagor Engine.
//!
//! Layouts follow the loader in the open-source Dagor Engine (BSD-3-Clause, Gaijin Entertainment);
//! see THIRD_PARTY.md. Nothing here writes to, patches or redistributes game files.

pub mod anim;
pub mod blk;
pub mod dxp;
pub mod grp;
pub mod level;
pub mod model;
pub mod reader;
pub mod skeleton;
pub mod vromfs;
pub mod land;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("unexpected end of data at {0:#x}")]
    Eof(usize),
    #[error("{0}")]
    Format(String),
    #[error("decompression failed: {0}")]
    Decompress(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

pub type Result<T> = std::result::Result<T, Error>;

pub(crate) fn bad<T>(msg: impl Into<String>) -> Result<T> {
    Err(Error::Format(msg.into()))
}
