// Fork: deemix is moving from a built-in source to an official plugin. Both write Deezer's own
// catalogue tags, so the fork's deemix rules hold for either.
export const isDeemixSource = (source: string | null | undefined) =>
  source === "deemix" || source === "plugin:deemix";
