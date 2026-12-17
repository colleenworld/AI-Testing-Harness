import { defineConfig } from '@prisma/composer/config';
import { nodeBuild } from '@prisma/composer/node/control';
import { nextjsBuild } from '@prisma/composer/nextjs/control';
import { prismaCloud, prismaState } from '@prisma/composer-prisma-cloud/control';
import { definePrismaConfig } from 'prisma/config';

export default definePrismaConfig({
  deploy: defineConfig({
    entry: './apps/harness/src/module.ts',
    extensions: [prismaCloud({ region: 'us-east-1' }), nodeBuild(), nextjsBuild()],
    state: prismaState(),
  }),
});
