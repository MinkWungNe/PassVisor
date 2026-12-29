// ============================================================================
// File: oauth.rs
// Description: Google Drive authorization for Desktop (OAuth 2.0 PKCE S256 via
//              loopback TCP listener + system browser) and Android (native
//              Google Account Picker via Play Services AuthorizationClient JNI).
// ============================================================================

#[cfg(not(target_os = "android"))]
use std::io::BufRead;
use std::io::Read;
use std::time::Duration;

use rand::rngs::OsRng;
use rand::RngCore;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::crypto::cipher::ct_eq;
use crate::util::unix_now_secs as current_unix_secs;
use super::encoding::{base64url_encode, url_decode, url_encode};
use super::SyncError;

// ============================================================================
// Constants & OAuth Token/Profile Models
// ============================================================================

pub const GOOGLE_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
pub const GOOGLE_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
pub const GOOGLE_DRIVE_ABOUT_URL: &str = "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)";
pub const GOOGLE_DRIVE_APPDATA_SCOPE: &str = "https://www.googleapis.com/auth/drive.appdata";

pub const ONEDRIVE_AUTH_URL: &str = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
pub const ONEDRIVE_TOKEN_URL: &str = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
pub const ONEDRIVE_ME_URL: &str = "https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName";
pub const ONEDRIVE_SCOPES: &str = "Files.ReadWrite.AppFolder offline_access User.Read";

pub const ANDROID_PLAY_SERVICES_REFRESH_SENTINEL: &str = "__android_play_services__";

#[cfg(not(target_os = "android"))]
pub const DEFAULT_GDRIVE_CLIENT_ID: &str = match option_env!("PASSVISOR_GDRIVE_CLIENT_ID") {
    Some(v) => v,
    None => "",
};

#[cfg(not(target_os = "android"))]
pub const DEFAULT_GDRIVE_CLIENT_SECRET: &str = match option_env!("PASSVISOR_GDRIVE_CLIENT_SECRET") {
    Some(v) => v,
    None => "",
};

pub const DEFAULT_GDRIVE_WEB_CLIENT_ID: &str = match option_env!("PASSVISOR_GDRIVE_WEB_CLIENT_ID") {
    Some(v) => v,
    None => "",
};

pub const DEFAULT_ONEDRIVE_CLIENT_ID: &str = match option_env!("PASSVISOR_ONEDRIVE_CLIENT_ID") {
    Some(v) => v,
    None => "",
};

#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct OAuthTokenBundle {
    pub access_token: String,
    pub refresh_token: String,
    #[zeroize(skip)]
    pub expires_at: i64,
    #[zeroize(skip)]
    pub account_email: Option<String>,
}

#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
struct TokenResponseJson {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    #[zeroize(skip)]
    #[serde(default = "default_expires_in")]
    expires_in: i64,
}

#[derive(Deserialize)]
struct OAuthErrorJson {
    #[serde(default)]
    error: Option<String>,
}

fn sanitize_oauth_error_code(resp: ureq::Response) -> Option<String> {
    let mut raw = Vec::new();
    let _ = resp.into_reader().take(4096).read_to_end(&mut raw);
    let parsed: OAuthErrorJson = serde_json::from_slice(&raw).ok()?;
    let code = parsed.error?.trim().to_string();
    if code.is_empty() {
        return None;
    }
    let clean: String = code
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
        .take(64)
        .collect();
    if clean.is_empty() { None } else { Some(clean) }
}

fn default_expires_in() -> i64 {
    3600
}

#[derive(Deserialize)]
struct DriveAboutResponse {
    user: Option<DriveUser>,
}

#[derive(Deserialize)]
struct DriveUser {
    #[serde(rename = "emailAddress")]
    email_address: Option<String>,
}

#[derive(Deserialize)]
#[cfg(not(target_os = "android"))]
struct GraphMeResponse {
    mail: Option<String>,
    #[serde(rename = "userPrincipalName")]
    user_principal_name: Option<String>,
}

// ============================================================================
// OneDrive OAuth 2.0 PKCE Flow
// ============================================================================

// ----------------------------------------------------------------------------
// 1. resolve_onedrive_client_id
// - Resolves the active OneDrive OAuth Client ID from user override or build env.
//
// Args:
//   - custom_client_id: Optional user-supplied Client ID.
//
// Return:
//   - Result<String, SyncError>: Resolved non-empty Client ID or InvalidConfig error.
// ----------------------------------------------------------------------------
pub fn resolve_onedrive_client_id(custom_client_id: Option<&str>) -> Result<String, SyncError> {
    if let Some(id) = custom_client_id.map(str::trim).filter(|s| !s.is_empty()) {
        return Ok(id.to_string());
    }
    if !DEFAULT_ONEDRIVE_CLIENT_ID.trim().is_empty() {
        return Ok(DEFAULT_ONEDRIVE_CLIENT_ID.trim().to_string());
    }
    Err(SyncError::InvalidConfig(
        "OneDrive OAuth Client ID is not configured. Set PASSVISOR_ONEDRIVE_CLIENT_ID or enter a custom Client ID.".to_string(),
    ))
}

// ----------------------------------------------------------------------------
// 2. build_onedrive_authorize_url
// - Constructs the Microsoft identity platform OAuth 2.0 PKCE authorization URL.
//
// Args:
//   - client_id: OneDrive OAuth application Client ID.
//   - redirect_uri: Loopback redirect URI.
//   - code_challenge: Base64url-encoded S256 PKCE challenge.
//   - state: Random anti-CSRF state token.
//
// Return:
//   - String: Full authorization URL to open in the system browser.
// ----------------------------------------------------------------------------
pub fn build_onedrive_authorize_url(
    client_id: &str,
    redirect_uri: &str,
    code_challenge: &str,
    state: &str,
) -> String {
    format!(
        "{}?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&state={}&response_mode=query",
        ONEDRIVE_AUTH_URL,
        url_encode(client_id),
        url_encode(redirect_uri),
        url_encode(ONEDRIVE_SCOPES),
        url_encode(code_challenge),
        url_encode(state),
    )
}

// ----------------------------------------------------------------------------
// 3. refresh_onedrive_access_token_with_endpoint
// - Exchanges a OneDrive refresh token for a fresh access token (and optional rotated refresh token).
//
// Args:
//   - token_url: Microsoft token endpoint URL.
//   - client_id: OneDrive OAuth application Client ID.
//   - refresh_token: Stored refresh token string.
//
// Return:
//   - Result<(Zeroizing<String>, Option<Zeroizing<String>>, i64), SyncError>:
//     New access token, optional rotated refresh token, and expiry Unix timestamp.
// ----------------------------------------------------------------------------
pub type OneDriveTokenRefreshResult = (Zeroizing<String>, Option<Zeroizing<String>>, i64);

pub fn refresh_onedrive_access_token_with_endpoint(
    token_url: &str,
    client_id: &str,
    refresh_token: &str,
) -> Result<OneDriveTokenRefreshResult, SyncError> {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(30))
        .build();

    let form_body = Zeroizing::new(format!(
        "client_id={}&refresh_token={}&scope={}&grant_type=refresh_token",
        url_encode(client_id),
        url_encode(refresh_token),
        url_encode(ONEDRIVE_SCOPES),
    ));

    let resp = agent
        .post(token_url)
        .set("Content-Type", "application/x-www-form-urlencoded")
        .send_string(form_body.as_str())
        .map_err(|e| match e {
            ureq::Error::Status(400 | 401 | 403, _) => SyncError::AuthExpired(
                "OneDrive session expired or was revoked. Please sign in again.".to_string(),
            ),
            ureq::Error::Status(code, _) => {
                SyncError::Provider(format!("OneDrive token refresh failed (HTTP {})", code))
            }
            ureq::Error::Transport(t) => {
                SyncError::Network(format!("OneDrive token refresh network error: {}", t))
            }
        })?;

    let raw_body = Zeroizing::new(
        resp.into_string()
            .map_err(|e| SyncError::Network(format!("Failed reading OneDrive refresh response: {}", e)))?,
    );
    let token_json: TokenResponseJson = serde_json::from_str(&raw_body)
        .map_err(|e| SyncError::InvalidFormat(format!("Invalid OneDrive token JSON: {}", e)))?;

    let expires_at = current_unix_secs() + token_json.expires_in.max(60);
    let access = Zeroizing::new(token_json.access_token.clone());
    let new_refresh = token_json
        .refresh_token
        .as_deref()
        .filter(|s| !s.is_empty())
        .map(|s| Zeroizing::new(s.to_string()));
    Ok((access, new_refresh, expires_at))
}

#[cfg(not(target_os = "android"))]
fn fetch_onedrive_account_email(agent: &ureq::Agent, access_token: &str) -> Option<String> {
    let auth = Zeroizing::new(format!("Bearer {}", access_token));
    let resp = agent
        .get(ONEDRIVE_ME_URL)
        .set("Authorization", auth.as_str())
        .call()
        .ok()?;
    let raw_body = resp.into_string().ok()?;
    let parsed: GraphMeResponse = serde_json::from_str(&raw_body).ok()?;
    parsed
        .mail
        .filter(|s| !s.trim().is_empty())
        .or(parsed.user_principal_name)
}

// ----------------------------------------------------------------------------
// 4. run_onedrive_pkce_oauth_flow
// - Runs interactive Desktop OneDrive OAuth 2.0 PKCE flow via a loopback TCP listener.
//
// Args:
//   - client_id: OneDrive OAuth application Client ID.
//   - open_browser: Callback that launches the authorization URL in the system browser.
//
// Return:
//   - Result<OAuthTokenBundle, SyncError>: Authorized token bundle with account email.
// ----------------------------------------------------------------------------
#[cfg(not(target_os = "android"))]
pub fn run_onedrive_pkce_oauth_flow<F>(
    client_id: &str,
    open_browser: F,
) -> Result<OAuthTokenBundle, SyncError>
where
    F: FnOnce(&str) -> Result<(), SyncError>,
{
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| SyncError::Provider(format!("Failed to bind OAuth loopback listener: {}", e)))?;
    let port = listener
        .local_addr()
        .map_err(|e| SyncError::Provider(format!("Failed to read OAuth listener port: {}", e)))?
        .port();
    listener
        .set_nonblocking(true)
        .map_err(|e| SyncError::Provider(format!("Failed configuring OAuth listener: {}", e)))?;

    let redirect_uri = format!("http://localhost:{}", port);
    let (code_verifier, code_challenge) = generate_pkce_pair();
    let expected_state = generate_oauth_state();
    let auth_url = build_onedrive_authorize_url(client_id, &redirect_uri, &code_challenge, &expected_state);

    open_browser(&auth_url)?;

    let code = accept_oauth_callback_from_listener(
        &listener,
        &expected_state,
        OAuthCallbackProvider::OneDrive,
        Duration::from_secs(180),
    )?;
    let mut bundle = exchange_auth_code_with_endpoint(
        ONEDRIVE_TOKEN_URL,
        None,
        client_id,
        None,
        code.as_str(),
        code_verifier.as_str(),
        &redirect_uri,
    )?;
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(15))
        .build();
    bundle.account_email = fetch_onedrive_account_email(&agent, &bundle.access_token);
    Ok(bundle)
}

#[cfg(target_os = "android")]
pub fn run_onedrive_pkce_oauth_flow<F>(
    _client_id: &str,
    _open_browser: F,
) -> Result<OAuthTokenBundle, SyncError>
where
    F: FnOnce(&str) -> Result<(), SyncError>,
{
    Err(SyncError::Provider(
        "OneDrive interactive OAuth is currently available on Desktop; use S3, WebDAV, or Google Drive on Android.".to_string(),
    ))
}

// ============================================================================
// Google Drive OAuth 2.0 PKCE & Token Exchange
// ============================================================================

// ----------------------------------------------------------------------------
// 5. resolve_client_credentials
// - Resolves Google Drive OAuth Client ID and optional Client Secret.
//
// Args:
//   - custom_client_id: Optional BYO Google OAuth Client ID.
//   - custom_client_secret: Optional BYO Google OAuth Client Secret.
//
// Return:
//   - Result<(String, Option<String>), SyncError>: Resolved client ID and optional secret.
// ----------------------------------------------------------------------------
pub fn resolve_client_credentials(
    custom_client_id: Option<&str>,
    custom_client_secret: Option<&str>,
) -> Result<(String, Option<String>), SyncError> {
    #[cfg(target_os = "android")]
    {
        let _ = (custom_client_id, custom_client_secret);
        return Ok(("android_play_services".to_string(), None));
    }

    #[cfg(not(target_os = "android"))]
    {
        let custom_id = custom_client_id.map(str::trim).filter(|s| !s.is_empty());
        let custom_secret = custom_client_secret.map(str::trim).filter(|s| !s.is_empty());

        if let Some(id) = custom_id {
            return Ok((id.to_string(), custom_secret.map(str::to_string)));
        }
        if !DEFAULT_GDRIVE_CLIENT_ID.trim().is_empty() {
            let default_secret = if DEFAULT_GDRIVE_CLIENT_SECRET.trim().is_empty() {
                None
            } else {
                Some(DEFAULT_GDRIVE_CLIENT_SECRET.trim().to_string())
            };
            return Ok((DEFAULT_GDRIVE_CLIENT_ID.trim().to_string(), default_secret));
        }

        Err(SyncError::InvalidConfig(
            "Google Drive OAuth Client ID is not configured. Enter your own Google OAuth Client ID in BYO Client settings.".to_string(),
        ))
    }
}

// ----------------------------------------------------------------------------
// 6. generate_pkce_pair
// - Generates a high-entropy PKCE verifier and SHA-256 (S256) challenge pair.
//
// Return:
//   - (Zeroizing<String>, String): Zeroized code_verifier and Base64url code_challenge.
// ----------------------------------------------------------------------------
pub fn generate_pkce_pair() -> (Zeroizing<String>, String) {
    let mut verifier_bytes = [0u8; 48];
    OsRng.fill_bytes(&mut verifier_bytes);
    let verifier = Zeroizing::new(base64url_encode(&verifier_bytes));
    verifier_bytes.zeroize();
    let digest = Sha256::digest(verifier.as_bytes());
    let challenge = base64url_encode(&digest);
    (verifier, challenge)
}

// ----------------------------------------------------------------------------
// 7. generate_oauth_state
// - Generates a random 192-bit Base64url anti-CSRF OAuth state token.
//
// Return:
//   - String: Random URL-safe state string.
// ----------------------------------------------------------------------------
pub fn generate_oauth_state() -> String {
    let mut bytes = [0u8; 24];
    OsRng.fill_bytes(&mut bytes);
    let state = base64url_encode(&bytes);
    bytes.zeroize();
    state
}

// ----------------------------------------------------------------------------
// 8. build_google_authorize_url
// - Constructs the Google OAuth 2.0 PKCE authorization URL scoped to `drive.appdata`.
//
// Args:
//   - client_id: Google OAuth Client ID.
//   - redirect_uri: Loopback redirect URI.
//   - code_challenge: Base64url-encoded S256 PKCE challenge.
//   - state: Random anti-CSRF state token.
//
// Return:
//   - String: Full Google authorization URL.
// ----------------------------------------------------------------------------
pub fn build_google_authorize_url(
    client_id: &str,
    redirect_uri: &str,
    code_challenge: &str,
    state: &str,
) -> String {
    format!(
        "{}?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&state={}&access_type=offline&prompt=consent",
        GOOGLE_AUTH_URL,
        url_encode(client_id),
        url_encode(redirect_uri),
        url_encode(GOOGLE_DRIVE_APPDATA_SCOPE),
        url_encode(code_challenge),
        url_encode(state),
    )
}

// ----------------------------------------------------------------------------
// 9. parse_oauth_callback_query
// - Extracts and validates the OAuth authorization code and state from callback URI.
//
// Args:
//   - query_or_uri: Raw callback request target or query string.
//   - expected_state: Previously generated anti-CSRF state token.
//
// Return:
//   - Result<String, SyncError>: Verified authorization code or AuthCancelled/AuthExpired error.
// ----------------------------------------------------------------------------
pub fn parse_oauth_callback_query(
    query_or_uri: &str,
    expected_state: &str,
) -> Result<Zeroizing<String>, SyncError> {
    let query = match query_or_uri.split_once('?') {
        Some((_, q)) => q,
        None => query_or_uri,
    };
    let query = query.split('#').next().unwrap_or(query);

    let mut code: Option<Zeroizing<String>> = None;
    let mut state: Option<String> = None;
    let mut error: Option<String> = None;

    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let key = url_decode(k).unwrap_or_else(|_| k.to_string());
        let val = url_decode(v).unwrap_or_else(|_| v.to_string());
        match key.as_str() {
            "code" => code = Some(Zeroizing::new(val)),
            "state" => state = Some(val),
            "error" => error = Some(val),
            _ => {}
        }
    }

    let state_valid = state
        .as_deref()
        .map(|s| ct_eq(s.as_bytes(), expected_state.as_bytes()))
        .unwrap_or(false);
    if !state_valid {
        return Err(SyncError::AuthExpired(
            "OAuth state verification failed".to_string(),
        ));
    }

    if let Some(err) = error {
        if err == "access_denied" {
            return Err(SyncError::AuthCancelled);
        }
        return Err(SyncError::AuthExpired(format!(
            "OAuth authorization error: {}",
            err
        )));
    }
    code.filter(|c| !c.is_empty())
        .ok_or_else(|| SyncError::AuthExpired("Missing OAuth authorization code".to_string()))
}

// ----------------------------------------------------------------------------
// 10. exchange_auth_code_with_endpoint
// - Exchanges an OAuth 2.0 authorization code + PKCE verifier for access/refresh tokens.
//
// Args:
//   - token_url: OAuth token endpoint URL.
//   - about_url: Optional profile endpoint URL to fetch the account email.
//   - client_id: OAuth Client ID.
//   - client_secret: Optional OAuth Client Secret.
//   - code: Authorization code from the callback.
//   - code_verifier: Original PKCE code_verifier secret.
//   - redirect_uri: Exact redirect URI used in the authorization request.
//
// Return:
//   - Result<OAuthTokenBundle, SyncError>: Token bundle containing access/refresh tokens and expiry.
// ----------------------------------------------------------------------------
pub fn exchange_auth_code_with_endpoint(
    token_url: &str,
    about_url: Option<&str>,
    client_id: &str,
    client_secret: Option<&str>,
    code: &str,
    code_verifier: &str,
    redirect_uri: &str,
) -> Result<OAuthTokenBundle, SyncError> {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(30))
        .build();

    let mut form_body = Zeroizing::new(format!(
        "code={}&client_id={}&code_verifier={}&redirect_uri={}&grant_type=authorization_code",
        url_encode(code),
        url_encode(client_id),
        url_encode(code_verifier),
        url_encode(redirect_uri),
    ));
    if let Some(secret) = client_secret.filter(|s| !s.trim().is_empty()) {
        form_body.push_str("&client_secret=");
        form_body.push_str(&url_encode(secret.trim()));
    }

    let resp = agent
        .post(token_url)
        .set("Content-Type", "application/x-www-form-urlencoded")
        .send_string(form_body.as_str())
        .map_err(|e| match e {
            ureq::Error::Status(code, r) => match sanitize_oauth_error_code(r) {
                Some(err_code) => SyncError::AuthExpired(format!(
                    "Token exchange failed (HTTP {}): {}",
                    code, err_code
                )),
                None => SyncError::AuthExpired(format!("Token exchange failed (HTTP {})", code)),
            },
            ureq::Error::Transport(t) => {
                SyncError::Network(format!("Token exchange network error: {}", t))
            }
        })?;

    let raw_body = Zeroizing::new(
        resp.into_string()
            .map_err(|e| SyncError::Network(format!("Failed reading OAuth token response: {}", e)))?,
    );
    let token_json: TokenResponseJson = serde_json::from_str(&raw_body)
        .map_err(|e| SyncError::InvalidFormat(format!("Invalid OAuth token JSON: {}", e)))?;

    let refresh_token = token_json
        .refresh_token
        .as_deref()
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .ok_or_else(|| {
            SyncError::AuthExpired(
                "OAuth provider did not return a refresh token. Please revoke and reconnect."
                    .to_string(),
            )
        })?;

    let account_email = about_url.and_then(|u| fetch_drive_account_email(&agent, u, &token_json.access_token));
    let expires_at = current_unix_secs() + token_json.expires_in.max(60);

    Ok(OAuthTokenBundle {
        access_token: token_json.access_token.clone(),
        refresh_token,
        expires_at,
        account_email,
    })
}

// ----------------------------------------------------------------------------
// 11. refresh_access_token_with_endpoint
// - Exchanges a Google refresh token for a fresh short-lived access token.
//
// Args:
//   - token_url: Google OAuth token endpoint URL.
//   - client_id: Google OAuth Client ID.
//   - client_secret: Optional Google OAuth Client Secret.
//   - refresh_token: Stored refresh token string.
//
// Return:
//   - Result<(Zeroizing<String>, i64), SyncError>: New access token and expiry Unix timestamp.
// ----------------------------------------------------------------------------
pub fn refresh_access_token_with_endpoint(
    token_url: &str,
    client_id: &str,
    client_secret: Option<&str>,
    refresh_token: &str,
) -> Result<(Zeroizing<String>, i64), SyncError> {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(30))
        .build();

    let mut form_body = Zeroizing::new(format!(
        "client_id={}&refresh_token={}&grant_type=refresh_token",
        url_encode(client_id),
        url_encode(refresh_token),
    ));
    if let Some(secret) = client_secret.filter(|s| !s.trim().is_empty()) {
        form_body.push_str("&client_secret=");
        form_body.push_str(&url_encode(secret.trim()));
    }

    let resp = agent
        .post(token_url)
        .set("Content-Type", "application/x-www-form-urlencoded")
        .send_string(form_body.as_str())
        .map_err(|e| match e {
            ureq::Error::Status(400 | 401 | 403, _) => SyncError::AuthExpired(
                "Google Drive session expired or was revoked. Please sign in again.".to_string(),
            ),
            ureq::Error::Status(code, _) => {
                SyncError::Provider(format!("Google token refresh failed (HTTP {})", code))
            }
            ureq::Error::Transport(t) => {
                SyncError::Network(format!("Google token refresh network error: {}", t))
            }
        })?;

    let raw_body = Zeroizing::new(
        resp.into_string()
            .map_err(|e| SyncError::Network(format!("Failed reading refresh response: {}", e)))?,
    );
    let token_json: TokenResponseJson = serde_json::from_str(&raw_body)
        .map_err(|e| SyncError::InvalidFormat(format!("Invalid refresh token JSON: {}", e)))?;

    let expires_at = current_unix_secs() + token_json.expires_in.max(60);
    Ok((Zeroizing::new(token_json.access_token.clone()), expires_at))
}

fn fetch_drive_account_email(
    agent: &ureq::Agent,
    about_url: &str,
    access_token: &str,
) -> Option<String> {
    let auth = Zeroizing::new(format!("Bearer {}", access_token));
    let resp = agent
        .get(about_url)
        .set("Authorization", auth.as_str())
        .call()
        .ok()?;
    let raw_body = resp.into_string().ok()?;
    let parsed: DriveAboutResponse = serde_json::from_str(&raw_body).ok()?;
    parsed.user.and_then(|u| u.email_address)
}

// ============================================================================
// Loopback Callback UI & Desktop Authorization Flow
// ============================================================================

#[cfg(not(target_os = "android"))]
fn callback_query_is_success(target: &str) -> bool {
    let query = match target.split_once('?') {
        Some((_, q)) => q,
        None => "",
    };
    let query = query.split('#').next().unwrap_or(query);
    let mut has_code = false;
    let mut has_error = false;
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        if k == "code" && !v.is_empty() {
            has_code = true;
        } else if k == "error" && !v.is_empty() {
            has_error = true;
        }
    }
    has_code && !has_error
}

#[cfg(not(target_os = "android"))]
fn request_prefers_vietnamese(headers: &[String]) -> bool {
    for line in headers {
        if let Some((name, value)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("accept-language") {
                if let Some(first_pref) = value.split(',').next() {
                    let lang = first_pref
                        .split(';')
                        .next()
                        .unwrap_or("")
                        .trim()
                        .to_ascii_lowercase();
                    return lang == "vi" || lang.starts_with("vi-");
                }
            }
        }
    }
    false
}

#[cfg(not(target_os = "android"))]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum OAuthCallbackProvider {
    GoogleDrive,
    OneDrive,
}

#[cfg(not(target_os = "android"))]
const MAX_OAUTH_HTTP_LINE_BYTES: usize = 8192;

#[cfg(not(target_os = "android"))]
fn read_bounded_line<R: std::io::BufRead>(
    reader: &mut R,
    max_bytes: usize,
) -> std::io::Result<String> {
    let mut buf = Vec::new();
    let mut limited = reader.take((max_bytes + 1) as u64);
    limited.read_until(b'\n', &mut buf)?;
    if buf.len() > max_bytes {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "HTTP header line exceeded maximum length",
        ));
    }
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

#[cfg(not(target_os = "android"))]
fn accept_oauth_callback_from_listener(
    listener: &std::net::TcpListener,
    expected_state: &str,
    provider: OAuthCallbackProvider,
    timeout: Duration,
) -> Result<Zeroizing<String>, SyncError> {
    use std::io::{BufReader, Write};
    use std::time::Instant;

    let deadline = Instant::now() + timeout;
    loop {
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let mut reader = BufReader::new(&stream);
                let Ok(request_line) = read_bounded_line(&mut reader, MAX_OAUTH_HTTP_LINE_BYTES)
                else {
                    let _ = stream.write_all(
                        b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    );
                    continue;
                };
                let target = request_line
                    .split_whitespace()
                    .nth(1)
                    .unwrap_or("")
                    .to_string();
                let path_matches = match provider {
                    OAuthCallbackProvider::OneDrive => {
                        target.starts_with("/?") || target.starts_with("/callback")
                    }
                    OAuthCallbackProvider::GoogleDrive => target.starts_with("/callback"),
                };
                if !path_matches {
                    let _ = stream.write_all(
                        b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    );
                    continue;
                }

                let mut headers = Vec::new();
                for _ in 0..32 {
                    match read_bounded_line(&mut reader, MAX_OAUTH_HTTP_LINE_BYTES) {
                        Ok(hline) if !hline.is_empty() => {
                            let trimmed = hline.trim_end_matches(&['\r', '\n'][..]);
                            if trimmed.is_empty() {
                                break;
                            }
                            headers.push(trimmed.to_string());
                        }
                        _ => break,
                    }
                }

                // Validate anti-CSRF state BEFORE accepting or aborting the OAuth flow.
                // Reject mismatched/forged local probes with 400 and keep listening until deadline.
                let parsed_result = parse_oauth_callback_query(&target, expected_state);
                if matches!(
                    parsed_result,
                    Err(SyncError::AuthExpired(ref m)) if m == "OAuth state verification failed"
                ) {
                    let _ = stream.write_all(
                        b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    );
                    let _ = stream.flush();
                    continue;
                }

                let is_success = parsed_result.is_ok() && callback_query_is_success(&target);
                let is_vi = request_prefers_vietnamese(&headers);
                let html = render_oauth_callback_html_for_provider(provider, is_success, is_vi);
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    html.len(),
                    html
                );
                let _ = stream.write_all(response.as_bytes());
                let _ = stream.flush();
                return parsed_result;
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if Instant::now() >= deadline {
                    return Err(SyncError::AuthCancelled);
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => {
                return Err(SyncError::Provider(format!(
                    "OAuth callback listener error: {}",
                    e
                )))
            }
        }
    }
}

// ----------------------------------------------------------------------------
// 12. render_oauth_callback_html
// - Renders a localized (EN/VI) HTML confirmation page for the loopback OAuth callback.
//
// Args:
//   - is_success: Whether authorization succeeded.
//   - is_vietnamese: Whether the browser prefers Vietnamese (`Accept-Language: vi`).
//
// Return:
//   - String: Complete HTML document served to the user's browser tab.
// ----------------------------------------------------------------------------
#[cfg(not(target_os = "android"))]
pub fn render_oauth_callback_html(is_success: bool, is_vietnamese: bool) -> String {
    render_oauth_callback_html_for_provider(
        OAuthCallbackProvider::GoogleDrive,
        is_success,
        is_vietnamese,
    )
}

#[cfg(not(target_os = "android"))]
pub fn render_oauth_callback_html_for_provider(
    provider: OAuthCallbackProvider,
    is_success: bool,
    is_vietnamese: bool,
) -> String {
    let provider_name = match provider {
        OAuthCallbackProvider::GoogleDrive => "Google Drive",
        OAuthCallbackProvider::OneDrive => "OneDrive",
    };
    let (page_title, heading, body, clean_path) = match (is_success, is_vietnamese) {
        (true, true) => (
            "PassVisor — Liên kết thành công".to_string(),
            format!("Liên kết {} thành công", provider_name),
            "Bạn có thể đóng tab trình duyệt này và quay lại PassVisor",
            "/authorized",
        ),
        (false, true) => (
            "PassVisor — Đã hủy liên kết".to_string(),
            format!("Đã hủy liên kết {}", provider_name),
            "Không có quyền truy cập nào được cấp. Bạn có thể đóng tab này và thử lại trong PassVisor.",
            "/cancelled",
        ),
        (true, false) => (
            format!("PassVisor — {} Connected", provider_name),
            format!("{} Connected", provider_name),
            "You may close this browser tab and return to PassVisor",
            "/authorized",
        ),
        (false, false) => (
            "PassVisor — Cancelled".to_string(),
            "Authorization Cancelled".to_string(),
            "No access was granted. You may close this tab and try again in PassVisor.",
            "/cancelled",
        ),
    };

    let provider_logo = match provider {
        OAuthCallbackProvider::GoogleDrive => {
            r##"<svg class="drive-logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 87.3 78" aria-label="Google Drive">
        <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/>
        <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47"/>
        <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335"/>
        <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/>
        <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc"/>
        <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/>
      </svg>"##
        }
        OAuthCallbackProvider::OneDrive => {
            r##"<svg class="drive-logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 40" aria-label="OneDrive">
        <path d="M24.5 10.2C28.4 6.3 34.7 5.5 39.6 8.3c3.4 1.9 5.7 5.2 6.4 9 4.5.6 8 4.4 8 9.1 0 5.1-4.1 9.2-9.2 9.2H15.8C10.4 35.6 6 31.2 6 25.8c0-4.9 3.6-9 8.4-9.7 1.7-3.4 5.5-5.9 10.1-5.9z" fill="#0078d4"/>
      </svg>"##
        }
    };

    let connector_icon = if is_success {
        r#"<svg class="conn-arrow ok" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>"#
    } else {
        r#"<svg class="conn-arrow err" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>"#
    };

    format!(
        r##"<!DOCTYPE html>
<html lang="{lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{page_title}</title>
  <style>
    :root {{
      --bg: #f4f4f5;
      --card: #ffffff;
      --border: #e4e4e7;
      --text: #18181b;
      --muted: #52525b;
      --pv-facet-1: #646464;
      --pv-facet-2: #363636;
      --pv-facet-3: #787878;
      --pv-facet-4: #8c8c8c;
      --pv-facet-5: #525252;
      --pv-facet-6: #2a2a2a;
      --ok-fg: #10b981;
      --err-fg: #e11d48;
    }}
    @media (prefers-color-scheme: dark) {{
      :root {{
        --bg: #09090b;
        --card: #18181b;
        --border: #27272a;
        --text: #fafafa;
        --muted: #a1a1aa;
        --pv-facet-1: #a1a1aa;
        --pv-facet-2: #d4d4d8;
        --pv-facet-3: #71717a;
        --pv-facet-4: #52525b;
        --pv-facet-5: #b4b4bc;
        --pv-facet-6: #f4f4f5;
        --ok-fg: #34d399;
        --err-fg: #fb7185;
      }}
    }}
    * {{ box-sizing: border-box; }}
    html, body {{
      margin: 0;
      min-height: 100%;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }}
    .card {{
      width: 100%;
      max-width: 420px;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 24px;
      padding: 36px 28px;
      text-align: center;
      box-shadow: 0 20px 45px rgba(0, 0, 0, 0.08);
    }}
    .brand-flow {{
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 18px;
      margin-bottom: 24px;
    }}
    .drive-logo {{
      width: 42px;
      height: 38px;
      display: block;
      flex-shrink: 0;
    }}
    .conn-arrow {{
      width: 22px;
      height: 22px;
      flex-shrink: 0;
    }}
    .conn-arrow.ok {{ color: var(--ok-fg); }}
    .conn-arrow.err {{ color: var(--err-fg); }}
    .pv-logo {{
      width: 52px;
      height: 52px;
      display: block;
      flex-shrink: 0;
    }}
    h1 {{
      margin: 0 0 10px;
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.02em;
      line-height: 1.3;
    }}
    p {{
      margin: 0;
      font-size: 13.5px;
      color: var(--muted);
      line-height: 1.6;
    }}
  </style>
</head>
<body>
  <main class="card">
    <div class="brand-flow">
      {provider_logo}
      {connector_icon}
      <svg class="pv-logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2048 2048" aria-label="PassVisor">
        <polygon style="fill:var(--pv-facet-1)" points="919.03 1464.85 918.99 1626.27 727.87 1502.53 597.86 1277.37 630.69 1173.1 558.76 1048.51 488.99 1088.79 432.74 991.35 502.49 951.07 452.76 864.92 382.99 905.2 326.74 807.76 396.5 767.49 346.76 681.33 276.99 721.61 237.39 653 310.69 420.62 919.03 1464.85"/>
        <polygon style="fill:var(--pv-facet-2)" points="919.15 1120.86 919.03 1464.85 310.69 420.62 546.11 474.76 919.15 1120.86"/>
        <polygon style="fill:var(--pv-facet-5)" points="1735.08 420.62 1110.43 1502.53 918.99 1626.27 919.03 1464.85 919.03 1464.84 1528.88 420.62 1735.08 420.62"/>
        <polygon style="fill:var(--pv-facet-6)" points="1528.88 420.62 919.03 1464.84 919.15 1120.86 1327.03 420.62 1528.88 420.62"/>
        <polygon style="fill:var(--pv-facet-3);opacity:.75" points="1389.19 1019.81 1262.43 1239.35 1201.54 981.21 1143.59 735.54 1270.31 516.76 1328.72 763.45 1389.19 1019.81"/>
        <polygon style="fill:var(--pv-facet-4);opacity:.75" points="1242 1274.75 1186.25 1371.32 1125.1 1112.1 1066.84 865.16 1066.84 867.32 1125.46 766.68 1181.04 1016.32 1242 1274.75"/>
        <polygon style="fill:var(--pv-facet-6)" points="919.59 887.75 919.5 1004.07 919.37 1004.31 584.03 423.48 271.17 351.55 173.89 659.95 684.27 1543.96 918.96 1695.91 918.99 1695.89 918.93 1765.54 640.67 1585.39 110.37 666.9 231.64 282.46 621.93 372.2 919.59 887.75"/>
        <polygon style="fill:var(--pv-facet-6)" points="1937.63 303.68 1197.6 1585.43 918.93 1765.54 918.99 1695.89 1154.02 1543.99 1836.35 362.15 1293.42 362.15 919.5 1004.07 919.59 887.75 1259.81 303.68 1937.63 303.68"/>
      </svg>
    </div>
    <h1>{heading}</h1>
    <p>{body}</p>
  </main>
  <script>
    (function () {{
      try {{
        if (window.history && window.history.replaceState) {{
          window.history.replaceState(null, "", "{clean_path}");
        }}
      }} catch (e) {{}}
    }})();
  </script>
</body>
</html>"##,
        lang = if is_vietnamese { "vi" } else { "en" },
        page_title = page_title,
        provider_logo = provider_logo,
        connector_icon = connector_icon,
        heading = heading,
        body = body,
        clean_path = clean_path,
    )
}

// ----------------------------------------------------------------------------
// 13. run_pkce_oauth_flow
// - Runs interactive Desktop Google Drive OAuth 2.0 PKCE flow via loopback HTTP server.
//
// Args:
//   - client_id: Google OAuth Client ID.
//   - client_secret: Optional Google OAuth Client Secret.
//   - open_browser: Callback that opens the Google authorization URL in the system browser.
//
// Return:
//   - Result<OAuthTokenBundle, SyncError>: Authorized token bundle with Drive account email.
// ----------------------------------------------------------------------------
#[cfg(not(target_os = "android"))]
pub fn run_pkce_oauth_flow<F>(
    client_id: &str,
    client_secret: Option<&str>,
    open_browser: F,
) -> Result<OAuthTokenBundle, SyncError>
where
    F: FnOnce(&str) -> Result<(), SyncError>,
{
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| SyncError::Provider(format!("Failed to bind OAuth loopback listener: {}", e)))?;
    let port = listener
        .local_addr()
        .map_err(|e| SyncError::Provider(format!("Failed to read OAuth listener port: {}", e)))?
        .port();
    listener
        .set_nonblocking(true)
        .map_err(|e| SyncError::Provider(format!("Failed configuring OAuth listener: {}", e)))?;

    let redirect_uri = format!("http://127.0.0.1:{}/callback", port);
    let (code_verifier, code_challenge) = generate_pkce_pair();
    let expected_state = generate_oauth_state();
    let auth_url = build_google_authorize_url(client_id, &redirect_uri, &code_challenge, &expected_state);

    open_browser(&auth_url)?;

    let code = accept_oauth_callback_from_listener(
        &listener,
        &expected_state,
        OAuthCallbackProvider::GoogleDrive,
        Duration::from_secs(180),
    )?;
    exchange_auth_code_with_endpoint(
        GOOGLE_TOKEN_URL,
        Some(GOOGLE_DRIVE_ABOUT_URL),
        client_id,
        client_secret,
        code.as_str(),
        code_verifier.as_str(),
        &redirect_uri,
    )
}

// ============================================================================
// Android Play Services Authorization (JNI)
// ============================================================================

#[cfg(target_os = "android")]
fn call_android_drive_auth(
    interactive: bool,
    clear_old_token: Option<&str>,
    account_email: Option<&str>,
) -> Result<Zeroizing<String>, SyncError> {
    use jni::objects::{JObject, JValue};

    let (status, error_msg, access_token) = crate::android_jni::with_android_class(
        "com.minkwungne.passvisor.GoogleDriveAuthManager",
        |env, local_context, manager_cls| {
            let j_clear = match clear_old_token.filter(|s| !s.is_empty()) {
                Some(t) => env.new_string(t).map_err(|e| e.to_string())?.into(),
                None => JObject::null(),
            };
            let j_email = match account_email.filter(|s| !s.is_empty()) {
                Some(em) => env.new_string(em).map_err(|e| e.to_string())?.into(),
                None => JObject::null(),
            };
            let web_client_id = DEFAULT_GDRIVE_WEB_CLIENT_ID.trim();
            let j_web_client_id = if web_client_id.is_empty() {
                JObject::null()
            } else {
                env.new_string(web_client_id)
                    .map_err(|e| e.to_string())?
                    .into()
            };

            let result_obj = env
                .call_static_method(
                    manager_cls,
                    "authorize",
                    "(Landroid/content/Context;ZLjava/lang/String;Ljava/lang/String;Ljava/lang/String;)Lcom/minkwungne/passvisor/GoogleAuthResult;",
                    &[
                        JValue::Object(local_context),
                        JValue::Bool(if interactive { 1 } else { 0 }),
                        JValue::Object(&j_clear),
                        JValue::Object(&j_email),
                        JValue::Object(&j_web_client_id),
                    ],
                )
                .and_then(|v| v.l())
                .map_err(|e| format!("GoogleDriveAuthManager.authorize failed: {}", e))?;

            let status = crate::android_jni::call_opt_string_getter(env, &result_obj, "getStatus")?
                .unwrap_or_default();
            let error_msg =
                crate::android_jni::call_opt_string_getter(env, &result_obj, "getErrorMessage")?;
            let access_token =
                crate::android_jni::call_opt_string_getter(env, &result_obj, "getAccessToken")?
                    .map(Zeroizing::new);

            Ok((status, error_msg, access_token))
        },
    )
    .map_err(SyncError::Provider)?;

    match status.as_str() {
        "OK" => access_token
            .filter(|t| !t.is_empty())
            .ok_or_else(|| SyncError::Provider("Play Services returned empty access token".to_string())),
        "CANCELLED" => Err(SyncError::AuthCancelled),
        "EXPIRED" => Err(SyncError::AuthExpired(
            error_msg.unwrap_or_else(|| "Google Drive authorization expired".to_string()),
        )),
        _ => Err(SyncError::Provider(
            error_msg.unwrap_or_else(|| "Google Drive authorization failed".to_string()),
        )),
    }
}

// ----------------------------------------------------------------------------
// 14. clear_android_cached_token
// - Invalidates a cached Google Play Services OAuth token and clears Credential
//   Manager sign-in state on Android via JNI.
//
// Args:
//   - token: Optional previously issued access token to clear.
// ----------------------------------------------------------------------------
#[cfg(target_os = "android")]
pub fn clear_android_cached_token(token: Option<&str>) {
    use jni::objects::{JObject, JValue};

    let clean = token.map(str::trim).filter(|s| !s.is_empty());

    let _ = crate::android_jni::with_android_class(
        "com.minkwungne.passvisor.GoogleDriveAuthManager",
        |env, local_context, manager_cls| {
            let j_token: JObject = match clean {
                Some(t) => env.new_string(t).map_err(|e| e.to_string())?.into(),
                None => JObject::null(),
            };
            let _ = env.call_static_method(
                manager_cls,
                "clearCachedToken",
                "(Landroid/content/Context;Ljava/lang/String;)V",
                &[JValue::Object(local_context), JValue::Object(&j_token)],
            );
            Ok(())
        },
    );
}

// ----------------------------------------------------------------------------
// 15. refresh_android_play_services_token
// - Silently obtains a fresh Google Drive access token via Android Play Services.
//
// Args:
//   - clear_old_token: Optional expired token to clear before refreshing.
//   - account_email: Optional Google account email hint.
//
// Return:
//   - Result<(Zeroizing<String>, i64), SyncError>: Fresh access token and expiry timestamp.
// ----------------------------------------------------------------------------
#[cfg(target_os = "android")]
pub fn refresh_android_play_services_token(
    clear_old_token: Option<&str>,
    account_email: Option<&str>,
) -> Result<(Zeroizing<String>, i64), SyncError> {
    let token = call_android_drive_auth(false, clear_old_token, account_email)?;
    let expires_at = current_unix_secs() + 3300;
    Ok((token, expires_at))
}

#[cfg(target_os = "android")]
pub fn run_pkce_oauth_flow<F>(
    _client_id: &str,
    _client_secret: Option<&str>,
    _open_browser: F,
) -> Result<OAuthTokenBundle, SyncError>
where
    F: FnOnce(&str) -> Result<(), SyncError>,
{
    let access_token = call_android_drive_auth(true, None, None)?;
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(15))
        .build();
    let account_email =
        fetch_drive_account_email(&agent, GOOGLE_DRIVE_ABOUT_URL, access_token.as_str());
    let expires_at = current_unix_secs() + 3300;

    Ok(OAuthTokenBundle {
        access_token: access_token.to_string(),
        refresh_token: ANDROID_PLAY_SERVICES_REFRESH_SENTINEL.to_string(),
        expires_at,
        account_email,
    })
}

// ============================================================================
// Unit Tests
// ============================================================================

#[cfg(all(test, not(target_os = "android")))]
mod tests {
    use super::*;

    #[test]
    fn test_callback_query_is_success_detects_code_vs_error() {
        assert!(callback_query_is_success("/callback?code=abc123&state=xyz"));
        assert!(!callback_query_is_success("/callback?error=access_denied&state=xyz"));
        assert!(!callback_query_is_success("/callback?code=&state=xyz"));
        assert!(!callback_query_is_success("/callback"));
    }

    #[test]
    fn test_request_prefers_vietnamese_reads_primary_accept_language() {
        let vi_headers = vec![
            "Host: 127.0.0.1:12345".to_string(),
            "Accept-Language: vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7".to_string(),
        ];
        assert!(request_prefers_vietnamese(&vi_headers));

        let en_headers = vec![
            "Host: 127.0.0.1:12345".to_string(),
            "Accept-Language: en-US,en;q=0.9,vi;q=0.5".to_string(),
        ];
        assert!(!request_prefers_vietnamese(&en_headers));
        assert!(!request_prefers_vietnamese(&[]));
    }

    #[test]
    fn test_render_oauth_callback_html_bilingual_success_and_cancel() {
        let vi_ok = render_oauth_callback_html(true, true);
        assert!(vi_ok.contains(r#"<html lang="vi">"#));
        assert!(vi_ok.contains("Liên kết Google Drive thành công"));
        assert!(vi_ok.contains("Bạn có thể đóng tab trình duyệt này và quay lại PassVisor"));
        assert!(vi_ok.contains(r#"aria-label="Google Drive""#));
        assert!(vi_ok.contains(r#"aria-label="PassVisor""#));
        assert!(vi_ok.contains("conn-arrow ok"));
        assert!(vi_ok.contains("history.replaceState"));
        assert!(vi_ok.contains("/authorized"));
        assert!(!vi_ok.contains("Đã ủy quyền đồng bộ"));
        assert!(!vi_ok.contains("Đóng tab"));
        assert!(!vi_ok.contains("close-tab-btn"));
        assert!(!vi_ok.contains(r#"class="badge"#));

        let vi_err = render_oauth_callback_html(false, true);
        assert!(vi_err.contains("Đã hủy liên kết Google Drive"));
        assert!(vi_err.contains("conn-arrow err"));
        assert!(vi_err.contains("/cancelled"));
        assert!(!vi_err.contains("close-tab-btn"));
        assert!(!vi_err.contains(r#"class="badge"#));

        let en_ok = render_oauth_callback_html(true, false);
        assert!(en_ok.contains(r#"<html lang="en">"#));
        assert!(en_ok.contains("Google Drive Connected"));
        assert!(en_ok.contains("You may close this browser tab and return to PassVisor"));
        assert!(en_ok.contains(r#"aria-label="Google Drive""#));
        assert!(en_ok.contains(r#"aria-label="PassVisor""#));
        assert!(en_ok.contains("conn-arrow ok"));
        assert!(en_ok.contains("/authorized"));
        assert!(!en_ok.contains("Sync Authorized"));
        assert!(!en_ok.contains("Close tab"));
        assert!(!en_ok.contains("close-tab-btn"));
        assert!(!en_ok.contains(r#"class="badge"#));

        let en_err = render_oauth_callback_html(false, false);
        assert!(en_err.contains("Authorization Cancelled"));
        assert!(en_err.contains("conn-arrow err"));
        assert!(en_err.contains("/cancelled"));
        assert!(!en_err.contains("close-tab-btn"));
        assert!(!en_err.contains(r#"class="badge"#));
    }

    #[test]
    fn test_render_onedrive_oauth_callback_html_branding() {
        let en_ok = render_oauth_callback_html_for_provider(
            OAuthCallbackProvider::OneDrive,
            true,
            false,
        );
        assert!(en_ok.contains("OneDrive Connected"));
        assert!(en_ok.contains(r#"aria-label="OneDrive""#));
        assert!(!en_ok.contains("Google Drive"));

        let vi_ok = render_oauth_callback_html_for_provider(
            OAuthCallbackProvider::OneDrive,
            true,
            true,
        );
        assert!(vi_ok.contains("Liên kết OneDrive thành công"));
        assert!(!vi_ok.contains("Google Drive"));
    }

    #[test]
    fn test_loopback_listener_ignores_wrong_state_probe_and_accepts_valid_callback() {
        use std::io::{Read, Write};
        use std::net::{TcpListener, TcpStream};
        use std::thread;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        listener.set_nonblocking(true).unwrap();

        let expected_state = "STATE_SECRET_DUMMY_12345";
        let client = thread::spawn(move || {
            // 1) Local rogue probe with wrong state must receive 400 and NOT abort the listener
            let mut s1 = TcpStream::connect(("127.0.0.1", port)).unwrap();
            s1.write_all(b"GET /?code=evil_code&state=WRONG_STATE HTTP/1.1\r\nHost: localhost\r\n\r\n")
                .unwrap();
            let mut r1 = String::new();
            let _ = s1.read_to_string(&mut r1);
            assert!(r1.starts_with("HTTP/1.1 400"));

            // 2) Legitimate browser callback with matching state succeeds
            let mut s2 = TcpStream::connect(("127.0.0.1", port)).unwrap();
            s2.write_all(
                b"GET /?code=valid_auth_code_999&state=STATE_SECRET_DUMMY_12345 HTTP/1.1\r\nHost: localhost\r\n\r\n",
            )
            .unwrap();
            let mut r2 = String::new();
            let _ = s2.read_to_string(&mut r2);
            assert!(r2.starts_with("HTTP/1.1 200"));
            assert!(r2.contains("OneDrive Connected"));
        });

        let code = accept_oauth_callback_from_listener(
            &listener,
            expected_state,
            OAuthCallbackProvider::OneDrive,
            Duration::from_secs(5),
        )
        .unwrap();
        client.join().unwrap();
        assert_eq!(code.as_str(), "valid_auth_code_999");
    }

    #[test]
    fn test_token_exchange_error_sanitizes_raw_http_body() {
        use std::io::Write;
        use std::net::TcpListener;
        use std::thread;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut reader = std::io::BufReader::new(&stream);
                let mut content_len = 0usize;
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0
                        || line == "\r\n"
                        || line == "\n"
                    {
                        break;
                    }
                    if let Some((k, v)) = line.split_once(':') {
                        if k.trim().eq_ignore_ascii_case("content-length") {
                            content_len = v.trim().parse::<usize>().unwrap_or(0);
                        }
                    }
                }
                if content_len > 0 {
                    let mut req_body = vec![0u8; content_len];
                    let _ = reader.read_exact(&mut req_body);
                }
                let body = r#"{"error":"invalid_grant","error_description":"SENSITIVE_INTERNAL_TRACE_SECRET_999"}"#;
                let resp = format!(
                    "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes());
                let _ = stream.flush();
            }
        });

        let res = exchange_auth_code_with_endpoint(
            &format!("http://{}/token", addr),
            None,
            "dummy-client",
            None,
            "dummy-code",
            "dummy-verifier",
            "http://localhost:12345",
        );
        let _ = handle.join();
        let err_msg = res.err().expect("expected error").to_string();
        assert!(err_msg.contains("invalid_grant"));
        assert!(!err_msg.contains("SENSITIVE_INTERNAL_TRACE_SECRET_999"));
    }
}
