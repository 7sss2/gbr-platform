import { notifications } from '@mantine/notifications';
import { callFunction, FunctionError } from '../functions';
import i18n from '../i18n';

const NOT_CONFIGURED = 'SITE_HOOK_NOT_CONFIGURED';

/**
 * Asks the public site to rebuild after a successful save. Never throws: a failed request only warns,
 * the save stays. Success means a build was queued, not that the site changed yet. An unset dispatch
 * (local, or a stack without a site) is the normal state and stays quiet.
 */
export async function triggerSiteRebuild(): Promise<void> {
  try {
    await callFunction('site-rebuild', { body: {} });
    notifications.show({ color: 'teal', message: i18n.t('admin.siteUpdateQueued') });
  } catch (e) {
    if (e instanceof FunctionError && e.code === NOT_CONFIGURED) return;
    notifications.show({ color: 'yellow', message: i18n.t('admin.siteRebuildFailed') });
  }
}
