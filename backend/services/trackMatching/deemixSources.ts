// Fork: the deemix plugin writes Deezer's own catalogue tags, so the fork's deemix rules hold
// for its downloads.
export const isDeemixSource = (source: string | null | undefined) => source === "plugin:deemix";
