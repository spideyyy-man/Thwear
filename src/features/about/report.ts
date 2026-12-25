/**
 * What "Share error details" sends: where in the code it broke, and on what. The error's own message is
 * left out because it can quote the user's data, such as the name of an outfit.
 */
export function errorReport(error: Error, app: string, system: string): string {
  const frames = (error.stack ?? '')
    .replace(error.message, '')
    .split('\n')
    .filter((line) => /^\s+at .+:\d+:\d+\)?$/.test(line))
    .slice(0, 20);
  return [`thwear ${app}, ${system}`, error.name, ...frames].join('\n');
}
