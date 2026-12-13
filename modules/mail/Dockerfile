# Sending mail from the archive (module mail): Postfix, built on this server by 'obento up' from Alpine's
# packages. It only passes mail on to each account's own provider (Gmail's smtp.gmail.com, or the account's
# smtp= server), signed in as that account; it never delivers mail itself. Its settings and start script come
# from the host (mail-send.cf, mail-send.sh), so only a package change needs a new image.
#
# To update: change the Alpine version here and the image tag in compose.yml, then 'obento update && obento up'.
FROM alpine:3.22
RUN apk add --no-cache postfix cyrus-sasl cyrus-sasl-login ca-certificates
EXPOSE 587
