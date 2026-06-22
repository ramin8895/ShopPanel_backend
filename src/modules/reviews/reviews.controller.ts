import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsIn } from 'class-validator';
import { ReviewsService } from './reviews.service';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';

class SetReviewStatusDto {
  @IsIn(['PENDING', 'APPROVED', 'REJECTED'])
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
}

@UseGuards(TenantOwnershipGuard)
@Controller('reviews')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  findAll(@Query('status') status?: string) {
    return this.reviews.findAll(status);
  }

  @Patch(':id')
  setStatus(@Param('id') id: string, @Body() dto: SetReviewStatusDto) {
    return this.reviews.setStatus(id, dto.status);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.reviews.remove(id);
  }
}
