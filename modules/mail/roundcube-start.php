<?php
/**
 * obento_start (module mail): opens the webmail in the archive's unified folder, "Unified/All mail" (every
 * account in one list, newest first), instead of INBOX, which stays empty in the archive: each account is its
 * own folder. People who have no unified folder (before 'obento update') land in INBOX as before.
 *
 * compose.yml mounts this file into Roundcube's plugin folder; install.sh updates it in place and restarts
 * the webmail when it changes.
 */
class obento_start extends rcube_plugin
{
    public $task = 'login';

    public function init()
    {
        $this->add_hook('login_after', [$this, 'login_after']);
    }

    public function login_after($args)
    {
        if (($args['_task'] ?? 'mail') !== 'mail' || !empty($args['_mbox']) || !empty($args['_action'])) {
            return $args;
        }
        $unified = 'Unified/All mail';
        if (rcmail::get_instance()->get_storage()->folder_exists($unified)) {
            $args['_mbox'] = $unified;
        }
        return $args;
    }
}
