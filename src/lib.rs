// Table headers keep the literal column names inline with their widths.
#![allow(clippy::print_literal)]

// One module per concern. Their items are re-exported at the crate root, so
// callers keep using `nauvi::get_pods`, `nauvi::LogOptions`, ...
mod access;
mod age;
mod cli;
mod client;
mod describe;
mod exec;
mod get;
mod logs;
mod metrics;
mod overview;
mod pods;
mod portforward;
mod prometheus;
mod prometheus_cluster;
mod prometheus_disk;
mod shell_kubeconfig;
mod usage_history;
mod usage_reference;
mod workload_usage;

pub mod action_access;
pub mod actions;
pub mod applications;
pub mod ask_ai;
pub mod ask_ai_skill;
pub mod attach;
pub mod auth;
pub mod bounded_list;
pub mod catalog;
pub mod cli_links;
pub mod connect_timeout;
pub mod context_mode;
pub mod debug;
pub mod errors;
pub mod exec_credentials;
pub mod forward_client;
pub mod heap;
pub mod helm;
pub mod human;
pub mod image_security;
pub mod kubeconfig_edit;
pub mod kubectl_download;
pub mod links;
pub mod liveness;
#[cfg(feature = "mcp")]
pub mod mcp;
pub mod node_shell;
pub mod owner;
pub mod poll;
pub mod problems;
pub mod proxy;
pub mod proxy_tls;
pub mod reconnect;
pub mod registry_tags;
pub mod resources;
pub mod show_request;
pub mod terminal;
pub mod text;
pub mod watch;
pub mod workload_logs;

pub use access::*;
pub(crate) use age::*;
pub use catalog::{list_contexts, ContextInfo, ContextTarget};
pub use cli::*;
pub use client::*;
pub use describe::*;
pub use errors::error_text;
pub use exec::*;
pub use forward_client::for_port_forwards;
pub use get::*;
pub use logs::*;
pub use metrics::*;
pub use overview::*;
pub use pods::*;
pub use portforward::*;
pub use prometheus::*;
pub use prometheus_cluster::*;
pub use prometheus_disk::*;
pub use shell_kubeconfig::*;
pub use usage_history::*;
pub use usage_reference::*;
pub use workload_logs::*;
pub use workload_usage::*;
