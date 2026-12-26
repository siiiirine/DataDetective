/** Puts quotation marks around names that would otherwise break a sentence, such as whole survey questions. */
export const say = (name: string): string => (/[?!.:,;]/.test(name.trim().slice(-1)) || name.trim().split(/\s+/).length > 3 ? `“${name.trim()}”` : name);
