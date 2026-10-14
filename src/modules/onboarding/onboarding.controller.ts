import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { IsIn } from 'class-validator';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { OnboardingService } from './onboarding.service';

class OnboardingActionDto {
  /** dismiss = بستن چک‌لیست | restore = نمایش دوباره | visited = سایت را دید */
  @IsIn(['dismiss', 'restore', 'visited'])
  action!: 'dismiss' | 'restore' | 'visited';
}

@UseGuards(TenantOwnershipGuard)
@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly svc: OnboardingService) {}

  @Get()
  get() {
    return this.svc.get();
  }

  @Patch()
  update(@Body() dto: OnboardingActionDto) {
    return this.svc.update(dto.action);
  }
}
