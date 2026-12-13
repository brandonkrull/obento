<?php
// Webmail settings for the archive (module mail). install.sh copies this next to the archive's settings and
// the Roundcube image includes it after its own.
//
// Mail written here goes out through mail-send, signed in with the person's archive password (Roundcube's
// default %u/%p), and only from their own addresses. Each provider keeps the sent copy (Gmail saves it in Sent)
// and the sync brings it back, so the webmail doesn't save one too; drafts go to the archive's Drafts folder,
// the one folder people can change.
$config['sent_mbox'] = '';
$config['drafts_mbox'] = 'Drafts';
// A new person's identities (who they can send as), from mail-accounts; others are added in Settings.
$config['virtuser_file'] = '/var/roundcube/obento/virtuser';
