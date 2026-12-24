/** A "contains" pattern in which %, _ and \\ mean themselves. Use with ESCAPE '\\'. */
export const likeTerm = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;
