#!/usr/bin/env bash
# The script behind the SU-TermServ proxy action (see action.yml, issue #50).
#
# 1. Writes the effective FHIR settings (ADR 0008): the module's settings file
#    plus the proxy entry and the trusted MII IG template names.
# 2. With a client certificate: starts the nginx proxy for the host in
#    SU_TERMSERV_HOST and waits until SU-TermServ answers through it (ADR 0009).
#    Without one: selects https://tx.fhir.org, or fails when FALLBACK is not
#    'true'.
#
# Input (environment): SU_TERMSERV_CLIENT_CERT, SU_TERMSERV_CLIENT_KEY,
#   SU_TERMSERV_CLIENT_PASSWORD, SU_TERMSERV_HOST, FALLBACK, CONTAINER,
#   MODULE_SETTINGS, ACTION_DIR; RUNNER_TEMP, GITHUB_OUTPUT and
#   GITHUB_STEP_SUMMARY from the runner.
# Output (GITHUB_OUTPUT): tx, mode, host, fhir-settings, container-name.
#
# scripts/su-termserv-proxy.test.mjs covers it offline with stand-ins for
# docker, openssl and curl.
set -euo pipefail

# Fixed versions: the nginx image is pinned by digest (docs/maintenance.md).
NGINX_IMAGE="nginx:1.30.4-alpine@sha256:97d490c12ba55b4946b01546d1c3ed324e8d41ab1c9fcb2a616aa470620e5b46"
DEFAULT_HOST="ontoserver.mii-termserv.de"
PROXY_URL="http://127.0.0.1:8090/fhir"
TEMPLATE_URL="https://github.com/medizininformatik-initiative/ig-template-mii-kds"
TEMPLATE_LOCAL="#ig-template"

cert="${SU_TERMSERV_CLIENT_CERT:-}"
key="${SU_TERMSERV_CLIENT_KEY:-}"
password="${SU_TERMSERV_CLIENT_PASSWORD:-}"
host="${SU_TERMSERV_HOST:-}"
host="${host:-${DEFAULT_HOST}}"
fallback="${FALLBACK:-true}"
container="${CONTAINER:-su-termserv-proxy}"
module_settings="${MODULE_SETTINGS:-.github/fhir-settings.json}"
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"

output() { echo "$1=$2" >> "${GITHUB_OUTPUT}"; }

# --- 1. Effective FHIR settings (ADR 0008) -----------------------------------
# The module's file is a copy made when the module was created. IG Publisher
# 2.3.1+ and validators from 6.10.4 on refuse the plain-HTTP local proxy unless
# it is allowed; IG Publisher 3.0.5+ stops on the MII IG template unless it is
# listed under trustedTemplates. Both are added when missing; everything else
# the module set is kept; "all" is never added.
settings="${RUNNER_TEMP}/su-termserv-fhir-settings.json"
base='{}'
if [[ -s "${module_settings}" ]]; then
  if ! jq --exit-status 'type == "object"' "${module_settings}" >/dev/null 2>&1; then
    echo "::error::${module_settings} is not a JSON object."
    exit 1
  fi
  base="$(cat "${module_settings}")"
fi
jq --null-input \
  --argjson base "${base}" \
  --arg proxy "${PROXY_URL}" \
  --arg template_url "${TEMPLATE_URL}" \
  --arg template_local "${TEMPLATE_LOCAL}" '
  $base
  | .servers = ((.servers // []) as $s
      | if any($s[]; .url == $proxy) then $s
        else $s + [{"url": $proxy, "type": "fhir", "authenticationType": "none",
                    "allowHttp": true, "allowPrivateNetwork": true}] end)
  | .trustedTemplates = ((.trustedTemplates // []) + [$template_url, $template_local] | unique)
' > "${settings}"
output fhir-settings "${settings}"
echo "FHIR settings: $(jq --compact-output '{servers: [.servers[].url], trustedTemplates}' "${settings}")"

# --- 2. Without a certificate: fallback or failure ---------------------------
if [[ -z "${cert}" || -z "${key}" || -z "${password}" ]]; then
  if [[ "${fallback}" != "true" ]]; then
    echo "::error::SU-TermServ client certificate not configured (certificate, key and password are all required) and fallback is off."
    exit 1
  fi
  echo "::notice::No SU-TermServ client certificate configured — falling back to the public HL7 terminology server https://tx.fhir.org. Some MII-specific value sets may not fully expand (a QA note, not a failure)."
  output tx "https://tx.fhir.org"
  output mode "fallback"
  output host ""
  output container-name ""
  echo "Terminology: public HL7 fallback (https://tx.fhir.org)" >> "${summary}"
  exit 0
fi

# --- 3. With a certificate: start the proxy ----------------------------------
# The host goes into the nginx configuration, so only a plain host name is
# accepted (ADR 0009).
if [[ ! "${host}" =~ ^[A-Za-z0-9.-]+$ ]]; then
  echo "::error::SU_TERMSERV_HOST '${host}' is not a host name."
  exit 1
fi

nginx_dir="${RUNNER_TEMP}/su-termserv-proxy"
mkdir -p "${nginx_dir}/certs"
sed "s/__SU_TERMSERV_HOST__/${host}/" "${ACTION_DIR}/nginx.conf" > "${nginx_dir}/nginx.conf"
grep --quiet "proxy_pass https://${host};" "${nginx_dir}/nginx.conf"

printf '%s' "${cert}" | base64 --decode > "${nginx_dir}/certs/client-cert.pem"
printf '%s' "${key}" | base64 --decode > "${nginx_dir}/certs/client-key-encrypted.key"
SU_TERMSERV_CLIENT_PASSWORD="${password}" openssl rsa \
  -in "${nginx_dir}/certs/client-key-encrypted.key" \
  -out "${nginx_dir}/certs/client-key.key" \
  -passin env:SU_TERMSERV_CLIENT_PASSWORD
rm -f "${nginx_dir}/certs/client-key-encrypted.key"
chmod 600 "${nginx_dir}/certs/"*

docker run --detach --name "${container}" \
  --volume "${nginx_dir}/nginx.conf:/etc/nginx/nginx.conf:ro" \
  --volume "${nginx_dir}/certs:/etc/nginx/certs:ro" \
  --publish 8090:80 \
  "${NGINX_IMAGE}" >/dev/null

# Ready means nginx answers AND SU-TermServ accepts the certificate:
# /fhir/metadata goes through to the upstream. No automatic fallback here — a
# silent switch to tx.fhir.org would change QA results unnoticed (ADR 0009).
ready=false
for _ in {1..10}; do
  if curl --silent --fail --max-time 20 --output /dev/null "${PROXY_URL}/metadata"; then
    ready=true
    break
  fi
  sleep 2
done
if [[ "${ready}" != "true" ]]; then
  echo "::error::SU-TermServ is not reachable through the proxy (GET /fhir/metadata failed). Check the client certificate and the host, or switch the host with SU_TERMSERV_HOST (docs/adr/0009)."
  docker logs "${container}" || true
  exit 1
fi

output tx "${PROXY_URL}"
output mode "su-termserv"
output host "${host}"
output container-name "${container}"
echo "Terminology: SU-TermServ (${host}) via client-certificate proxy" >> "${summary}"
