// robots.txt & sitemap.xml, domainnya otomatis ngikut host yang dibuka.
export default function handler(req, res) {
  const host = String(req.headers.host || '').replace(/[^a-z0-9.:-]/gi, '');
  const base = `https://${host}`;
  if (req.query?.file === 'sitemap') {
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    return res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${base}/</loc></url></urlset>\n`);
  }
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  return res.end(`User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ${base}/sitemap.xml\n`);
}
