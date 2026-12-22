/** Remotes as written in the configuration of the repository. Pure. */

export interface RemoteInfo {
  name: string;
  url: string;
  /** Only when it is not the one fetched from. */
  pushUrl?: string;
}

/** Output of `git config --list -z`, where addresses are not rewritten by `url.….insteadOf`. */
export function parseRemotes(output: string): RemoteInfo[] {
  const remotes = new Map<string, RemoteInfo>();
  for (const entry of output.split('\0')) {
    const [, name, key, value] = /^remote\.(.+)\.(url|pushurl)\n(.*)$/s.exec(entry) ?? [];
    if (!name) {
      continue;
    }
    const remote = remotes.get(name) ?? { name, url: '' };
    remotes.set(name, remote);
    if (key === 'pushurl') {
      remote.pushUrl ??= value;
    } else {
      remote.url ||= value;
    }
  }
  return [...remotes.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The address without the password or token some people write in it. */
export const shownUrl = (url: string): string => url.replace(/^([a-z][\w+.-]*:\/\/[^/@:]*):[^/@]*@/i, '$1:•••@');

export function isRemoteName(name: string): boolean {
  return !/[\s~^:?*[\\/]|\.\.|@\{|^[-.]|\.$|\.lock$/.test(name) && name !== '';
}
