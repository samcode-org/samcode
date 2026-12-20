import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://samcode.dev',
  base: '/docs',
  integrations: [
    starlight({
      title: 'SamCode Docs',
      description: 'The open-source coding agent that works with any model.',
      logo: {
        light: './src/assets/samcode-logo-light.svg',
        dark: './src/assets/samcode-logo-dark.svg',
        replacesTitle: true,
      },
      customCss: ['./src/styles/brand.css'],
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/samcode-org/samcode' }],
      sidebar: [
        {
          label: 'Guides',
          items: [{ autogenerate: { directory: 'guides' } }],
        },
      ],
    }),
  ],
});
