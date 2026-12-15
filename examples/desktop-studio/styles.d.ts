declare module '*.css' {
    const classes: Record<string, Parameters<import('@anikitenko/fdo-sdk').DOM['createClassFromStyle']>[0]>;
    export default classes;
}
