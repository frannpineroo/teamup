/** The short label in front of a terminal: the CLI id in capitals, SH for a plain shell. */
export function cliTag(cli: string): string {
  return cli ? cli.toUpperCase() : 'SH'
}

export function CliTag({ cli }: { cli: string }) {
  return <span className="cli-tag">{cliTag(cli)}</span>
}
