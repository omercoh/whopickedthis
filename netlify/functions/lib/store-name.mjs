// Netlify Blobs are shared by the live site and every preview of it, so data is
// kept apart by name. Version 1.0 uses a store called "quiz"; 2.0 never opens it.
// Only the live site gets the real store: anything else, or a deploy that can't
// be told apart, gets the test one.
export const storeName = (deployContext) => (deployContext === 'production' ? 'v2' : 'v2-test');
