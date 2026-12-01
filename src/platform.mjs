export function getConfig(env = process.env) {
  const host = env.ZEN_HOST || '127.0.0.1';
  const port = Number.parseInt(env.ZEN_DEBUG_PORT || '9222', 10) || 9222;
  return {
    host,
    port,
    wsUrl: `ws://${host}:${port}/session`,
  };
}

export function getLaunchHint(port = 9222, platform = process.platform) {
  if (platform === 'win32') {
    return `"C:\\Program Files\\Zen Browser\\zen.exe" --remote-debugging-port ${port}`;
  }
  if (platform === 'darwin') {
    return `/Applications/Zen.app/Contents/MacOS/zen --remote-debugging-port ${port}`;
  }
  return `zen-browser --remote-debugging-port ${port}`;
}

export function getRestartHint(port = 9222, platform = process.platform) {
  if (platform === 'win32') {
    return `Stop-Process -Name zen -Force; Start-Process "C:\\Program Files\\Zen Browser\\zen.exe" -ArgumentList "--remote-debugging-port","${port}"`;
  }
  if (platform === 'darwin') {
    return `killall zen && /Applications/Zen.app/Contents/MacOS/zen --remote-debugging-port ${port}`;
  }
  return `pkill zen && zen-browser --remote-debugging-port ${port}`;
}
