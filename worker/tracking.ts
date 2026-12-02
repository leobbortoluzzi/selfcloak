// Also embedded into the inline panel. Keep this function self-contained.
export function buildTrackingUrl(campaignUrl: string, template: string, format = 'url'): string {
    const suffix = template.replace(/^\?/, '');
    if (format === 'suffix') return suffix;
    if (!campaignUrl) return '';
    const url = new URL(campaignUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) throw new Error('Invalid campaign URL');
    const dynamicKeys = new Set([...new URLSearchParams(suffix).keys()].map(key => key.toLowerCase()));
    for (const key of [...url.searchParams.keys()]) {
        if (dynamicKeys.has(key.toLowerCase())) url.searchParams.delete(key);
    }
    // Append dynamic macros literally, without corrupting their braces or the URL path.
    return url.toString().replace(/\?$/, '') + (url.search ? '&' : '?') + suffix;
}
