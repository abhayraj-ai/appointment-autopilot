// Fail closed: a route that needs a secret refuses to run without it, with a
// message that names the variable but never its value.
export class ConfigError extends Error {
  constructor(name: string) { super(`Missing configuration: ${name}`); this.name = "ConfigError"; }
}

export const env = {
  required(name: string): string {
    const value = process.env[name];
    if (!value) throw new ConfigError(name);
    return value;
  },
  has: (...names: string[]) => names.every(n => !!process.env[n]),
};
