#!/bin/sh
# Source from the repository root in bash or zsh.
cisokit_configure() {
  [ ! -e STOP ] || { echo 'STOP is present. Confirm why setup was paused with the operator before retrying.' >&2; return 1; }
  [ ! -e .env ] || { echo 'Move .env to a protected location outside the checkout and load settings in this shell. For generated settings use docker compose --env-file instead.' >&2; return 1; }
  [ -f selfhost/config-check.mjs ] || { echo 'Source configure from the CISOKit repository root.' >&2; return 1; }
  [ "$#" -le 2 ] || { echo 'Choose one provider and protocol.' >&2; return 1; }
  case "${1:-local}" in
    local)
      [ "$#" -le 1 ] || { echo 'Local sign-in takes no protocol.' >&2; return 1; }
      (unset SSO_PROVIDER SSO_PROTOCOL; node selfhost/config-check.mjs --select) || return 1
      unset SSO_PROVIDER SSO_PROTOCOL ;;
    okta|google_workspace|entra_id)
      case "${2:-oidc}" in oidc|saml) ;; *) echo 'Choose oidc or saml.' >&2; return 1 ;; esac
      if [ "$1" = google_workspace ]; then
        echo 'Google Workspace SCIM requires an operator-managed bridge. Verify deactivation before admitting staff.'
      fi
      SSO_PROVIDER="$1" SSO_PROTOCOL="${2:-oidc}" node selfhost/config-check.mjs --select || return 1
      export SSO_PROVIDER="$1" SSO_PROTOCOL="${2:-oidc}"
      ;;
    *) echo 'Choose local, okta, google_workspace or entra_id.' >&2; return 1 ;;
  esac
  echo 'Configuration ready in this shell.'
}
cisokit_configure "$@"
