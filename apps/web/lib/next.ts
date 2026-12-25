/** Only same-site paths are followed after login, so a crafted link cannot send someone elsewhere. */
export const safeNext = (next: string | null) => (next && /^\/(?![/\\])/.test(next) ? next : "/genie");
