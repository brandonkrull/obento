//! Pip's shell: a small, real shell for children. It works on real files inside the
//! child's home folder only, and never starts other programs.

pub mod adventures;
pub mod commands;
pub mod complete;
pub mod files;
pub mod parse;
pub mod path;
pub mod quests;
pub mod world;
