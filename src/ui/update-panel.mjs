export function shouldAutoOpenUpdatePanel(update, openedVersions) {
  if (update?.status !== 'available' || !update.hasUpdate || !update.latestVersion
    || update.isDismissed || update.requiresRestart || !update.canSelfUpdate || !update.hasAsset
    || openedVersions.has(update.latestVersion)) return false;

  openedVersions.add(update.latestVersion);
  return true;
}
