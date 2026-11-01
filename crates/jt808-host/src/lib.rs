//! Shared native application services; no GUI, HTTP listener or Java runtime is required.
mod codec;
mod contract;
mod local_files;
mod reference;
mod registry;
mod run;
mod storage;
pub use codec::*;
pub use contract::*;
pub use local_files::local_profile_resources;
pub use reference::*;
pub use registry::*;
pub use run::*;
pub use storage::ResourceDocument;
