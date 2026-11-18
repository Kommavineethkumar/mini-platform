//! Discover ACP agents from the official catalog and resolve deferred launch commands.

use crate::acp_registration::Registration;
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::HashSet, env, fs, path::Path, time::Duration};

const REGISTRY_URL: &str = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
const MAX_REGISTRY_BYTES: usize = 1024 * 1024;
const MAX_AGENTS: usize = 512;

#[derive(Deserialize)]
struct Catalog {
    version: String,
    agents: Vec<Value>,
}

#[derive(Deserialize)]
struct Agent {
    id: String,
    name: String,
    version: String,
    description: String,
    distribution: serde_json::Map<String, Value>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Package {
    package: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    env: serde_json::Map<String, Value>,
}

#[derive(Clone, Copy)]
enum Runner {
    Npx,
    Uvx,
}

impl Runner {
    fn key(self) -> &'static str {
        match self {
            Self::Npx => "npx",
            Self::Uvx => "uvx",
        }
    }

    fn executable(self) -> Option<String> {
        let name = match (self, cfg!(windows)) {
            (Self::Npx, true) => return None, // The Windows npm shim requires a shell.
            (Self::Uvx, true) => "uvx.exe",
            _ => self.key(),
        };
        env::split_paths(&env::var_os("PATH")?)
            .filter(|dir| dir.is_absolute())
            .map(|dir| dir.join(name))
            .find(|path| is_executable(path))
            .and_then(|path| path.into_os_string().into_string().ok())
    }

    fn arguments(self, distribution: Package) -> Option<Vec<String>> {
        if !distribution.env.is_empty()
            || distribution.package.len() > 256
            || distribution.args.iter().any(|arg| {
                arg.len() > 256
                    || !arg
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._+-=".contains(&b))
            })
        {
            return None;
        }

        let (name, version) = match self {
            Self::Npx => distribution.package.rsplit_once('@')?,
            Self::Uvx => distribution
                .package
                .split_once("==")
                .or_else(|| distribution.package.split_once('@'))?,
        };
        let pin = semver::Version::parse(version.strip_prefix('v').unwrap_or(version)).ok()?;
        let mut args = match self {
            Self::Npx => {
                let valid_name = if let Some(scoped) = name.strip_prefix('@') {
                    scoped
                        .split_once('/')
                        .is_some_and(|(scope, name)| valid_id(scope) && valid_id(name))
                } else {
                    valid_id(name)
                };
                if !valid_name {
                    return None;
                }
                vec![
                    "--yes".into(),
                    "--registry=https://registry.npmjs.org".into(),
                    "--".into(),
                    distribution.package,
                ]
            }
            Self::Uvx => {
                if !valid_id(name) || !name.as_bytes().last()?.is_ascii_alphanumeric() {
                    return None;
                }
                // Use only version forms that are valid for both SemVer and Python pins.
                if !pin.pre.is_empty() || !pin.build.is_empty() {
                    return None;
                }
                vec![
                    "--no-config".into(),
                    "--isolated".into(),
                    "--no-env-file".into(),
                    "--default-index=https://pypi.org/simple".into(),
                    "--from".into(),
                    format!("{name}=={pin}"),
                    "--".into(),
                    name.into(),
                ]
            }
        };
        args.extend(distribution.args);
        Some(args)
    }
}

fn is_executable(path: &Path) -> bool {
    let Ok(metadata) = fs::metadata(path) else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.is_file() && metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    metadata.is_file()
}

fn valid_id(value: &str) -> bool {
    let alphanumeric = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    value.len() <= 128
        && value.bytes().next().is_some_and(alphanumeric)
        && value
            .bytes()
            .all(|b| alphanumeric(b) || b"._-".contains(&b))
}

impl Agent {
    fn resolve(&self, runners: &[(Runner, String)]) -> Option<(Runner, Registration)> {
        runners.iter().find_map(|(runner, command)| {
            let package = Package::deserialize(self.distribution.get(runner.key())?).ok()?;
            let registration = Registration {
                name: self.name.trim().into(),
                command: command.clone(),
                args: runner.arguments(package)?,
                profile: None,
                allow_turns: false,
            };
            registration.validate().ok()?;
            Some((*runner, registration))
        })
    }
}

fn upstream(message: &'static str) -> MiniError {
    MiniError::new(ErrorCode::UpstreamError, message)
}

fn parse_catalog(bytes: &[u8]) -> MiniResult<Vec<Agent>> {
    let catalog: Catalog = serde_json::from_slice(bytes)
        .map_err(|_| upstream("The ACP Registry returned an invalid catalog."))?;
    if !semver::Version::parse(&catalog.version).is_ok_and(|version| version.major == 1)
        || catalog.agents.len() > MAX_AGENTS
    {
        return Err(upstream(
            "The ACP Registry returned an unsupported catalog.",
        ));
    }

    let mut ids = HashSet::new();
    let mut agents = Vec::new();
    for row in catalog.agents {
        if let Some(id) = row["id"].as_str().filter(|id| valid_id(id)) {
            if !ids.insert(id.to_owned()) {
                return Err(upstream("The ACP Registry returned duplicate agent IDs."));
            }
        }
        let Ok(agent) = serde_json::from_value::<Agent>(row) else {
            continue;
        };
        let name = agent.name.trim();
        if valid_id(&agent.id)
            && !name.is_empty()
            && name.len() <= 100
            && !agent.name.chars().any(char::is_control)
            && agent.version.len() <= 128
            && agent
                .version
                .bytes()
                .next()
                .is_some_and(|b| b.is_ascii_alphanumeric())
            && agent
                .version
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._+-".contains(&b))
            && agent.description.len() <= 1024
            && !agent.description.chars().any(char::is_control)
        {
            agents.push(agent);
        }
    }
    Ok(agents)
}

async fn catalog() -> MiniResult<Vec<Agent>> {
    let client = reqwest::Client::builder()
        .https_only(true)
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| MiniError::internal("Could not initialize the ACP Registry client."))?;
    let mut response = client
        .get(REGISTRY_URL)
        .send()
        .await
        .map_err(|_| upstream("Could not reach the ACP Registry."))?;
    if !response.status().is_success() {
        return Err(upstream("The ACP Registry rejected the catalog request."));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| upstream("Could not read the ACP Registry catalog."))?
    {
        if chunk.len() > MAX_REGISTRY_BYTES - bytes.len() {
            return Err(upstream("The ACP Registry catalog is too large."));
        }
        bytes.extend_from_slice(&chunk);
    }
    parse_catalog(&bytes)
}

fn runners() -> Vec<(Runner, String)> {
    [Runner::Npx, Runner::Uvx]
        .into_iter()
        .filter_map(|runner| Some((runner, runner.executable()?)))
        .collect()
}

/// Public discovery rows. A null distribution means this agent cannot be registered here.
pub async fn list() -> MiniResult<Value> {
    let agents = catalog().await?;
    let runners = runners();
    let rows: Vec<_> = agents
        .iter()
        .map(|agent| {
            let distribution = agent.resolve(&runners).map(|(runner, _)| runner.key());
            json!({
                "id": agent.id,
                "name": agent.name.trim(),
                "version": agent.version,
                "description": agent.description,
                "distribution": distribution,
            })
        })
        .collect();
    Ok(Value::Array(rows))
}

/// Re-fetch the trusted catalog and resolve by ID. Package managers run only if the
/// registration is subsequently launched by the caller.
pub async fn resolve(id: &str) -> MiniResult<Registration> {
    if !valid_id(id) {
        return Err(MiniError::invalid("Invalid ACP Registry agent ID."));
    }
    let agents = catalog().await?;
    let agent = agents
        .iter()
        .find(|agent| agent.id == id)
        .ok_or_else(|| MiniError::not_found("ACP Registry agent not found."))?;
    agent
        .resolve(&runners())
        .map(|(_, registration)| registration)
        .ok_or_else(|| {
            MiniError::invalid("This agent has no supported distribution with an available runner.")
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn agent(distribution: Value) -> Agent {
        let bytes = json!({
            "version": "1.0.0",
            "agents": [{
                "id": "example",
                "name": "Example",
                "version": "1.2.3",
                "description": "Example ACP agent",
                "distribution": distribution,
            }]
        });
        parse_catalog(&serde_json::to_vec(&bytes).unwrap())
            .unwrap()
            .pop()
            .unwrap()
    }

    #[test]
    fn resolves_exact_pins_with_runner_option_boundaries() {
        let agent = agent(json!({
            "npx": {"package": "@example/agent@1.2.3", "args": ["--acp"]},
            "uvx": {"package": "example-agent@1.2.3", "args": ["acp"]},
        }));
        let (_, npm) = agent.resolve(&[(Runner::Npx, "/bin/npx".into())]).unwrap();
        assert_eq!(npm.args[2..], ["--", "@example/agent@1.2.3", "--acp"]);
        let (_, uv) = agent.resolve(&[(Runner::Uvx, "/bin/uvx".into())]).unwrap();
        assert_eq!(
            uv.args[4..],
            [
                "--from",
                "example-agent==1.2.3",
                "--",
                "example-agent",
                "acp"
            ]
        );
        assert!(npm.profile.is_none() && uv.profile.is_none());
        assert!(!npm.allow_turns && !uv.allow_turns);
    }

    #[test]
    fn rejects_unsafe_or_unsupported_launch_data() {
        let runners = [
            (Runner::Npx, "/bin/npx".into()),
            (Runner::Uvx, "/bin/uvx".into()),
        ];
        for distribution in [
            json!({"npx": {"package": "agent@latest"}}),
            json!({"npx": {"package": "https://example.org/agent@1.2.3"}}),
            json!({"npx": {"package": "@scope/../agent@1.2.3"}}),
            json!({"npx": {"package": "agent@1.2.3", "args": ["$(command)"]}}),
            json!({"npx": {"package": "agent@1.2.3", "env": {"TOKEN": "value"}}}),
            json!({"uvx": {"package": "agent>=1.2.3"}}),
            json!({"uvx": {"package": "agent==1.2.3", "command": "unvalidated"}}),
            json!({"binary": {"archive": "https://example.org/agent.zip"}}),
        ] {
            assert!(agent(distribution).resolve(&runners).is_none());
        }
    }

    #[test]
    fn rejects_ambiguous_agent_ids() {
        let result =
            parse_catalog(br#"{"version":"1.0.0","agents":[{"id":"example"},{"id":"example"}]}"#);
        assert!(matches!(result, Err(error) if error.code == ErrorCode::UpstreamError));
    }
}
