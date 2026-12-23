export function GoogleAnalytics() {
  const id = process.env.GOOGLE_TAG_ID?.trim();
  if (process.env.NODE_ENV !== 'production') return null;
  if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production') return null;
  if (!id || !/^GTM-[A-Z0-9]+$/.test(id)) return null;

  // The published container already configures GA4 and follows canvas history.
  // A second config call or manual page_view would double-count visits.
  return (
    <>
      <script>{`
        window.dataLayer = window.dataLayer || [];
        function gtag() { window.dataLayer.push(arguments); }
        gtag('set', 'allow_google_signals', false);
        gtag('set', 'allow_ad_personalization_signals', false);
        gtag('js', new Date());
      `}</script>
      <script async src={`https://www.googletagmanager.com/gtm.js?id=${id}`} />
    </>
  );
}
