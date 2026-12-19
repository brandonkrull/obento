# Mail for Chat (module mail; mail-search in compose.yml): Python plus Poppler's command-line tools (pdftotext,
# pdfinfo, pdftoppm), which read attachments' text and turn scanned pages into pictures for the vision model.
# Built on this server by 'obento up'; mail-search.py comes from the host, so only a package change needs a new
# image. Poppler is GPL; it's run as separate programs, never linked into anything of obento's.
#
# To update: change the versions here and the image tag in compose.yml, then 'obento update && obento up'.
FROM python:3.13-alpine3.22
RUN apk add --no-cache poppler-utils
