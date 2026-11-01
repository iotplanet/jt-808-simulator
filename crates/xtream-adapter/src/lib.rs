//! Optional xtream-codec reference integration, isolated from the core.
mod catalog;
mod http;
pub mod mapping;
mod observation;
mod trace;
pub use catalog::{Catalog, EntityBinding};
pub use http::{XtreamConfig, XtreamReference};
pub use observation::*;
