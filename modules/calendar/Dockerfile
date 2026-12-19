# Calendars (module calendar): Radicale, the calendar server, and vdirsyncer, which keeps Google calendars and
# their copies here in step (calendar-sync.sh runs it in this image). Built on this server by 'obento up' from
# Alpine's packages; the settings come from the host (radicale.conf, rights, calendar-sync.py).
#
# To update: change the Alpine version here and the image tag in compose.yml, then 'obento update && obento up'.
FROM alpine:3.22
RUN apk add --no-cache radicale vdirsyncer ca-certificates
EXPOSE 5232
