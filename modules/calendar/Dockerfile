# Calendars (module calendar): Radicale, the calendar server, and vdirsyncer, which keeps Google calendars and
# their copies here in step (calendar-sync.sh runs it in this image). Built on this server by 'obento up' from
# Alpine's packages; the settings come from the host (radicale.conf, rights, calendar-sync.py).
#
# To update or change it: change the image tag in compose.yml and calendar-sync.sh (and the Alpine version here
# when updating), then 'obento update && obento up'. A new tag is what makes 'obento up' build it again.
FROM alpine:3.22
RUN apk add --no-cache radicale vdirsyncer ca-certificates
# Radicale refuses an event file holding two or more changed dates of a repeating event without the series itself
# ("Main component missing"; still so in 3.9.3). Google sends exactly that for an invitation to some dates of
# someone else's series, and the Google sync then stops for that calendar. Each changed date has been counted by
# the time of that check, so accept the file. The build fails if Radicale's code there has changed.
RUN python3 - <<'PATCH'
import glob
path = glob.glob("/usr/lib/python3*/site-packages/radicale/item/filter.py")[0]
old = """        if main is None:
            raise ValueError("Main component missing")
        yield main, False, recurrences
"""
new = """        if main is None:
            return  # obento: only changed dates of a series, each yielded above
        yield main, False, recurrences
"""
code = open(path).read()
assert code.count(old) == 1, "Radicale's filter.py changed: check the patch in modules/calendar/Dockerfile"
open(path, "w").write(code.replace(old, new))
PATCH
EXPOSE 5232
