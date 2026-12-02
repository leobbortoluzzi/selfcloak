export const PLATFORM_PRESETS = {
    meta: {
        label: 'Meta',
        urlTemplate: '?utm_source={{site_source_name}}&utm_medium=paid_social&utm_campaign={{campaign.id}}&utm_content={{ad.id}}',
        note: 'Uses Meta dynamic parameters for the source, campaign, and ad.',
    },
    google: {
        label: 'Google · Search / Display / Video',
        urlTemplate: '?utm_source=google&utm_medium=cpc&utm_campaign={campaignid}&utm_content={creative}',
        note: 'Uses Google ValueTrack for the campaign and creative identifiers.',
    },
    google_pmax: {
        label: 'Google · Performance Max',
        urlTemplate: '?utm_source=google&utm_medium=cpc&utm_campaign={campaignid}&utm_content={assetgroupid}',
        note: 'Uses the Performance Max campaign and asset group identifiers.',
    },
    google_demandgen: {
        label: 'Google · Demand Gen',
        urlTemplate: '?utm_source=google&utm_medium=paid_media&utm_campaign={campaignid}&utm_content={creative}',
        note: 'Uses the Demand Gen campaign and creative identifiers.',
    },
} as const;
