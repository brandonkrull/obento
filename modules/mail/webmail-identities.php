<?php
// Adds each person's addresses from mail-accounts to their webmail identities (module mail), for people who
// already use Roundcube: it makes identities only when someone signs in for the first time. Run inside the
// roundcube container by 'sudo obento setup mail'; reads the virtuser list install.sh writes
// ("<address> <person>") and Roundcube's own database. It adds what's missing and leaves alone people who
// haven't signed in yet (theirs come at their first sign-in). The only identities it changes are the ones
// Roundcube made up at someone's first sign-in from their archive login, like brandon@dovecot, which can't
// send: it removes them and makes the person's first address the default. Others are never changed.
$db = new PDO('sqlite:/var/roundcube/db/sqlite.db');
$db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$users = $db->prepare('SELECT user_id FROM users WHERE username = ?');
$has = $db->prepare('SELECT 1 FROM identities WHERE user_id = ? AND del = 0 AND lower(email) = lower(?)');
$count = $db->prepare('SELECT count(*) FROM identities WHERE user_id = ? AND del = 0');
$add = $db->prepare("INSERT INTO identities (user_id, changed, standard, name, email) VALUES (?, datetime('now'), ?, ?, ?)");
$madeUp = $db->prepare("SELECT identity_id, standard, email FROM identities WHERE user_id = ? AND del = 0 AND lower(email) LIKE '%@dovecot'");
$remove = $db->prepare("UPDATE identities SET del = 1, standard = 0, changed = datetime('now') WHERE identity_id = ?");
$hasDefault = $db->prepare('SELECT 1 FROM identities WHERE user_id = ? AND del = 0 AND standard = 1');
$makeDefault = $db->prepare("UPDATE identities SET standard = 1, changed = datetime('now') WHERE identity_id = (SELECT min(identity_id) FROM identities WHERE user_id = ? AND del = 0 AND lower(email) = lower(?))");
$firstAddress = [];

foreach (file('/var/roundcube/obento/virtuser', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
    $fields = preg_split('/\s+/', trim($line));
    if (count($fields) != 2) {
        continue;
    }
    [$email, $person] = $fields;
    $firstAddress[$person] = $firstAddress[$person] ?? $email;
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

// Identities Roundcube made up from the archive login (<person>@dovecot): gone, and the person's first address
// from mail-accounts becomes the default if they're left without one.
foreach ($firstAddress as $person => $email) {
    $users->execute([$person]);
    foreach ($users->fetchAll(PDO::FETCH_COLUMN) as $user) {
        $madeUp->execute([$user]);
        foreach ($madeUp->fetchAll(PDO::FETCH_ASSOC) as $identity) {
            $remove->execute([$identity['identity_id']]);
            echo "Removed {$identity['email']} from $person's webmail identities (it can't send)\n";
        }
        $hasDefault->execute([$user]);
        if (!$hasDefault->fetchColumn()) {
            $makeDefault->execute([$user, $email]);
            echo "Made $email $person's default webmail identity\n";
        }
    }
}
