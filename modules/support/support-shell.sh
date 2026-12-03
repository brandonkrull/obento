#!/bin/bash
# The support account's login shell while support access is on (support.sh sets it; off, it's nologin).
# SSH and Tailscale SSH start every session, interactive or a single command, through the login shell; this one
# hands it to sudo, which records it (Defaults log_input, log_output in /etc/sudoers.d/obento-support).
# Without that sudo rule, support is off and sudo -n refuses, so the session ends here.
exec sudo -n /opt/obento/modules/support/support-session.sh "${SSH_CONNECTION%% *}" "$@"
