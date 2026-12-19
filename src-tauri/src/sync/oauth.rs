// ============================================================================
// File: oauth.rs
// Description: Google Drive authorization for Desktop (OAuth 2.0 PKCE S256 via
//              loopback TCP listener + system browser) and Android (native
//              Google Account Picker via Play Services AuthorizationClient JNI).
// ============================================================================

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rand::RngCore;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use super::encoding::{base64url_encode, url_decode, url_encode};
use super::SyncError;

pub const GOOGLE_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
pub const GOOGLE_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
pub const GOOGLE_DRIVE_ABOUT_URL: &str = "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)";
pub const GOOGLE_DRIVE_APPDATA_SCOPE: &str = "https://www.googleapis.com/auth/drive.appdata";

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

#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct OAuthTokenBundle {
    pub access_token: String,
    pub refresh_token: String,
    #[zeroize(skip)]
    pub expires_at: i64,
    #[zeroize(skip)]
    pub account_email: Option<String>,
}

#[derive(Deserialize)]
struct TokenResponseJson {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default = "default_expires_in")]
    expires_in: i64,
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

fn current_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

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

/// Generates a high-entropy PKCE verifier + S256 challenge pair.
pub fn generate_pkce_pair() -> (Zeroizing<String>, String) {
    let mut verifier_bytes = [0u8; 48];
    rand::thread_rng().fill_bytes(&mut verifier_bytes);
    let verifier = Zeroizing::new(base64url_encode(&verifier_bytes));
    let digest = Sha256::digest(verifier.as_bytes());
    let challenge = base64url_encode(&digest);
    (verifier, challenge)
}

pub fn generate_oauth_state() -> String {
    let mut bytes = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut bytes);
    base64url_encode(&bytes)
}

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

pub fn parse_oauth_callback_query(
    query_or_uri: &str,
    expected_state: &str,
) -> Result<String, SyncError> {
    let query = match query_or_uri.split_once('?') {
        Some((_, q)) => q,
        None => query_or_uri,
    };
    let query = query.split('#').next().unwrap_or(query);

    let mut code: Option<String> = None;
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
            "code" => code = Some(val),
            "state" => state = Some(val),
            "error" => error = Some(val),
            _ => {}
        }
    }

    if let Some(err) = error {
        if err == "access_denied" {
            return Err(SyncError::AuthCancelled);
        }
        return Err(SyncError::AuthExpired(format!(
            "Google OAuth authorization error: {}",
            err
        )));
    }
    if state.as_deref() != Some(expected_state) {
        return Err(SyncError::AuthExpired(
            "OAuth state verification failed".to_string(),
        ));
    }
    code.filter(|c| !c.is_empty())
        .ok_or_else(|| SyncError::AuthExpired("Missing OAuth authorization code".to_string()))
}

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
            ureq::Error::Status(code, r) => {
                let detail = r.into_string().unwrap_or_default();
                SyncError::AuthExpired(format!(
                    "Token exchange failed (HTTP {}): {}",
                    code, detail
                ))
            }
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
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            SyncError::AuthExpired(
                "Google did not return a refresh token. Please revoke and reconnect.".to_string(),
            )
        })?;

    let account_email = about_url.and_then(|u| fetch_drive_account_email(&agent, u, &token_json.access_token));
    let expires_at = current_unix_secs() + token_json.expires_in.max(60);

    Ok(OAuthTokenBundle {
        access_token: token_json.access_token,
        refresh_token,
        expires_at,
        account_email,
    })
}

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
    Ok((Zeroizing::new(token_json.access_token), expires_at))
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
pub fn render_oauth_callback_html(is_success: bool, is_vietnamese: bool) -> String {
    let (page_title, heading, body, clean_path) = match (is_success, is_vietnamese) {
        (true, true) => (
            "PassVisor — Liên kết thành công",
            "Liên kết Google Drive thành công",
            "Bạn có thể đóng tab trình duyệt này và quay lại PassVisor",
            "/authorized",
        ),
        (false, true) => (
            "PassVisor — Đã hủy liên kết",
            "Đã hủy liên kết Google Drive",
            "Không có quyền truy cập nào được cấp. Bạn có thể đóng tab này và thử lại trong PassVisor.",
            "/cancelled",
        ),
        (true, false) => (
            "PassVisor — Google Drive Connected",
            "Google Drive Connected",
            "You may close this browser tab and return to PassVisor",
            "/authorized",
        ),
        (false, false) => (
            "PassVisor — Cancelled",
            "Authorization Cancelled",
            "No access was granted. You may close this tab and try again in PassVisor.",
            "/cancelled",
        ),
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
      <svg class="drive-logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 87.3 78" aria-label="Google Drive">
        <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/>
        <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47"/>
        <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335"/>
        <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/>
        <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc"/>
        <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/>
      </svg>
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
        connector_icon = connector_icon,
        heading = heading,
        body = body,
        clean_path = clean_path,
    )
}

#[cfg(not(target_os = "android"))]
pub fn run_pkce_oauth_flow<F>(
    client_id: &str,
    client_secret: Option<&str>,
    open_browser: F,
) -> Result<OAuthTokenBundle, SyncError>
where
    F: FnOnce(&str) -> Result<(), SyncError>,
{
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::time::Instant;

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

    let deadline = Instant::now() + Duration::from_secs(180);
    let callback_target = loop {
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let mut reader = BufReader::new(&stream);
                let mut request_line = String::new();
                if reader.read_line(&mut request_line).is_ok() {
                    let target = request_line
                        .split_whitespace()
                        .nth(1)
                        .unwrap_or("")
                        .to_string();
                    if target.starts_with("/callback") {
                        let mut headers = Vec::new();
                        for _ in 0..32 {
                            let mut hline = String::new();
                            match reader.read_line(&mut hline) {
                                Ok(0) | Err(_) => break,
                                Ok(_) => {
                                    let trimmed = hline.trim_end_matches(&['\r', '\n'][..]);
                                    if trimmed.is_empty() {
                                        break;
                                    }
                                    headers.push(trimmed.to_string());
                                }
                            }
                        }
                        let is_success = callback_query_is_success(&target);
                        let is_vi = request_prefers_vietnamese(&headers);
                        let html = render_oauth_callback_html(is_success, is_vi);
                        let response = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            html.len(),
                            html
                        );
                        let _ = stream.write_all(response.as_bytes());
                        let _ = stream.flush();
                        break target;
                    }
                }
                let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if Instant::now() >= deadline {
                    return Err(SyncError::AuthCancelled);
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(e) => {
                return Err(SyncError::Provider(format!(
                    "OAuth callback listener error: {}",
                    e
                )))
            }
        }
    };

    let code = parse_oauth_callback_query(&callback_target, &expected_state)?;
    exchange_auth_code_with_endpoint(
        GOOGLE_TOKEN_URL,
        Some(GOOGLE_DRIVE_ABOUT_URL),
        client_id,
        client_secret,
        &code,
        &code_verifier,
        &redirect_uri,
    )
}

#[cfg(target_os = "android")]
fn call_android_drive_auth(
    interactive: bool,
    clear_old_token: Option<&str>,
    account_email: Option<&str>,
) -> Result<Zeroizing<String>, SyncError> {
    use jni::objects::{JClass, JObject, JString, JValue};
    use jni::JavaVM;

    let android_ctx = ndk_context::android_context();
    let vm_ptr = android_ctx.vm();
    let ctx_ptr = android_ctx.context();
    if vm_ptr.is_null() || ctx_ptr.is_null() {
        return Err(SyncError::Provider(
            "Android runtime context unavailable".to_string(),
        ));
    }

    let vm = unsafe { JavaVM::from_raw(vm_ptr.cast()) }
        .map_err(|e| SyncError::Provider(format!("JavaVM error: {}", e)))?;
    let mut env = vm
        .attach_current_thread()
        .map_err(|e| SyncError::Provider(format!("JNI attach error: {}", e)))?;

    let context_obj = unsafe { JObject::from_raw(ctx_ptr.cast()) };
    let local_context = env
        .new_local_ref(&context_obj)
        .map_err(|e| SyncError::Provider(format!("Context ref error: {}", e)))?;
    std::mem::forget(context_obj);

    let class_loader = env
        .call_method(&local_context, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])
        .and_then(|v| v.l())
        .map_err(|e| SyncError::Provider(format!("ClassLoader error: {}", e)))?;
    let manager_name = env
        .new_string("com.minkwungne.passvisor.GoogleDriveAuthManager")
        .map_err(|e| SyncError::Provider(e.to_string()))?;
    let cls_obj = env
        .call_method(
            &class_loader,
            "loadClass",
            "(Ljava/lang/String;)Ljava/lang/Class;",
            &[JValue::Object(&manager_name)],
        )
        .and_then(|v| v.l())
        .map_err(|e| SyncError::Provider(format!("Failed to load GoogleDriveAuthManager: {}", e)))?;
    let manager_cls = JClass::from(cls_obj);

    let j_clear = match clear_old_token.filter(|s| !s.is_empty()) {
        Some(t) => env
            .new_string(t)
            .map_err(|e| SyncError::Provider(e.to_string()))?
            .into(),
        None => JObject::null(),
    };
    let j_email = match account_email.filter(|s| !s.is_empty()) {
        Some(em) => env
            .new_string(em)
            .map_err(|e| SyncError::Provider(e.to_string()))?
            .into(),
        None => JObject::null(),
    };
    let web_client_id = DEFAULT_GDRIVE_WEB_CLIENT_ID.trim();
    let j_web_client_id = if web_client_id.is_empty() {
        JObject::null()
    } else {
        env.new_string(web_client_id)
            .map_err(|e| SyncError::Provider(e.to_string()))?
            .into()
    };

    let result_obj = env
        .call_static_method(
            &manager_cls,
            "authorize",
            "(Landroid/content/Context;ZLjava/lang/String;Ljava/lang/String;Ljava/lang/String;)Lcom/minkwungne/passvisor/GoogleAuthResult;",
            &[
                JValue::Object(&local_context),
                JValue::Bool(if interactive { 1 } else { 0 }),
                JValue::Object(&j_clear),
                JValue::Object(&j_email),
                JValue::Object(&j_web_client_id),
            ],
        )
        .and_then(|v| v.l())
        .map_err(|e| SyncError::Provider(format!("GoogleDriveAuthManager.authorize failed: {}", e)))?;

    let status_obj = env
        .call_method(&result_obj, "getStatus", "()Ljava/lang/String;", &[])
        .and_then(|v| v.l())
        .map_err(|e| SyncError::Provider(format!("Failed to read auth status: {}", e)))?;
    let status: String = env
        .get_string(&JString::from(status_obj))
        .map_err(|e| SyncError::Provider(format!("Failed to decode auth status: {}", e)))?
        .into();

    let err_obj = env
        .call_method(&result_obj, "getErrorMessage", "()Ljava/lang/String;", &[])
        .and_then(|v| v.l())
        .map_err(|e| SyncError::Provider(format!("Failed to read auth error: {}", e)))?;
    let error_msg: Option<String> = if err_obj.is_null() {
        None
    } else {
        Some(
            env.get_string(&JString::from(err_obj))
                .map_err(|e| SyncError::Provider(format!("Failed to decode auth error: {}", e)))?
                .into(),
        )
    };

    let token_obj = env
        .call_method(&result_obj, "getAccessToken", "()Ljava/lang/String;", &[])
        .and_then(|v| v.l())
        .map_err(|e| SyncError::Provider(format!("Failed to read accessToken: {}", e)))?;
    let access_token: Option<Zeroizing<String>> = if token_obj.is_null() {
        None
    } else {
        let s: String = env
            .get_string(&JString::from(token_obj))
            .map_err(|e| SyncError::Provider(format!("Failed to decode accessToken: {}", e)))?
            .into();
        Some(Zeroizing::new(s))
    };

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

#[cfg(target_os = "android")]
pub fn clear_android_cached_token(token: &str) {
    use jni::objects::{JClass, JObject, JValue};
    use jni::JavaVM;

    let clean = token.trim();
    if clean.is_empty() {
        return;
    }

    let android_ctx = ndk_context::android_context();
    let vm_ptr = android_ctx.vm();
    let ctx_ptr = android_ctx.context();
    if vm_ptr.is_null() || ctx_ptr.is_null() {
        return;
    }

    let Ok(vm) = (unsafe { JavaVM::from_raw(vm_ptr.cast()) }) else {
        return;
    };
    let Ok(mut env) = vm.attach_current_thread() else {
        return;
    };

    let context_obj = unsafe { JObject::from_raw(ctx_ptr.cast()) };
    let local_context = env.new_local_ref(&context_obj);
    std::mem::forget(context_obj);
    let Ok(local_context) = local_context else {
        return;
    };

    let Ok(class_loader_val) =
        env.call_method(&local_context, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])
    else {
        return;
    };
    let Ok(class_loader) = class_loader_val.l() else {
        return;
    };
    let Ok(manager_name) = env.new_string("com.minkwungne.passvisor.GoogleDriveAuthManager") else {
        return;
    };
    let Ok(cls_val) = env.call_method(
        &class_loader,
        "loadClass",
        "(Ljava/lang/String;)Ljava/lang/Class;",
        &[JValue::Object(&manager_name)],
    ) else {
        return;
    };
    let Ok(cls_obj) = cls_val.l() else {
        return;
    };
    let manager_cls = JClass::from(cls_obj);

    let Ok(j_token) = env.new_string(clean) else {
        return;
    };
    let j_token_obj: JObject = j_token.into();
    let _ = env.call_static_method(
        &manager_cls,
        "clearCachedToken",
        "(Landroid/content/Context;Ljava/lang/String;)V",
        &[JValue::Object(&local_context), JValue::Object(&j_token_obj)],
    );
}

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
}
