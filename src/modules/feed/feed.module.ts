import { Module } from '@nestjs/common';
import { FeedController } from './feed.controller';
import { TorobModule } from '../torob/torob.module';

@Module({
  imports: [TorobModule],
  controllers: [FeedController],
})
export class FeedModule {}
