<?php
// Adds each person's addresses from mail-accounts to their webmail identities (module mail), for people who
// already use Roundcube: it makes identities only when someone signs in for the first time. Run inside the
// roundcube container by 'sudo obento setup mail'; reads the virtuser list install.sh writes
// ("<address> <person>") and Roundcube's own database. It only adds what's missing, never changes or removes
// an identity, and leaves alone people who haven't signed in yet (theirs come at their first sign-in).
$db = new PDO('sqlite:/var/roundcube/db/sqlite.db');
$db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$users = $db->prepare('SELECT user_id FROM users WHERE username = ?');
$has = $db->prepare('SELECT 1 FROM identities WHERE user_id = ? AND del = 0 AND lower(email) = lower(?)');
$count = $db->prepare('SELECT count(*) FROM identities WHERE user_id = ? AND del = 0');
$add = $db->prepare("INSERT INTO identities (user_id, changed, standard, name, email) VALUES (?, datetime('now'), ?, ?, ?)");

foreach (file('/var/roundcube/obento/virtuser', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
    $fields = preg_split('/\s+/', trim($line));
    if (count($fields) != 2) {
        continue;
    }
    [$email, $person] = $fields;
    $users->execute([$person]);
    foreach ($users->fetchAll(PDO::FETCH_COLUMN) as $user) {
        $has->execute([$user, $email]);
        if ($has->fetchColumn()) {
            continue;
        }
        $count->execute([$user]);
        $first = $count->fetchColumn() == 0 ? 1 : 0;      // the first one becomes the default
        $add->execute([$user, $first, $person, $email]);
        echo "Added $email to $person's webmail identities\n";
    }
}
