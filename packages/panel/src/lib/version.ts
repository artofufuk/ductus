/** Which Ductus this is. Both come from the build, see vite.config.ts. */
declare const __DUCTUS_VERSION__: string;
declare const __DUCTUS_COMMIT__: string;

export const VERSION = __DUCTUS_VERSION__;

/** The version with the commit that it was built from, which tells two builds of one version apart. */
export const BUILD = __DUCTUS_COMMIT__ ? `${VERSION} (${__DUCTUS_COMMIT__})` : VERSION;
