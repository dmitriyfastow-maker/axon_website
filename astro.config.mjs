import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { POSTS } from './src/data/blog.ts';

const site = process.env.SITE_URL || 'https://vaxogroup.com';

export default defineConfig({
  site,
  output: 'static',
  trailingSlash: 'ignore',
  i18n: {
    defaultLocale: 'en',
    locales: ['en', 'ua', 'ru'],
    routing: { prefixDefaultLocale: false },
  },
  integrations: [
    sitemap({
      filter: (page) => !/\/(404|admin|demo|partner|room|fin|me|invoice|app|paid|gift|start|lab|level)\//.test(new URL(page).pathname),
      i18n: { defaultLocale: 'en', locales: { en: 'en', ua: 'uk', ru: 'ru' } },
      // lastmod only where a real date exists (blog posts); a build date on every page would tell search engines nothing.
      serialize(item) {
        const m = new URL(item.url).pathname.match(/\/blog\/([^/]+)\/?$/);
        const post = m && POSTS.find((p) => p.slug === m[1]);
        if (post) item.lastmod = new Date(post.date).toISOString();
        return item;
      },
    }),
  ],
});
