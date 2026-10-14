import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { StaffService } from './staff.service';
import { TenantOwnerGuard } from '../../common/guards/tenant-owner.guard';
import { NoImpersonation } from '../../common/decorators/auth.decorators';

/** کارمند با شماره موبایل اضافه می‌شود و خودش با همان شماره (کد پیامکی) وارد می‌شود */
class AddStaffDto {
  @IsString()
  @IsNotEmpty({ message: 'شماره موبایل الزامی است' })
  phone: string;

  @IsOptional() @IsString() @MaxLength(80) fullName?: string;
  @IsOptional() @IsIn(['STAFF', 'MANAGER']) role?: string;
}

@UseGuards(TenantOwnerGuard)
@Controller('staff')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  list() {
    return this.staff.list();
  }

  // افزودن کارمند = ساختن یک حساب با دسترسی ماندگار به فروشگاه.
  // در حالت جانشینی مسدود است تا ادمین نتواند برای خودش در پشتی بگذارد.
  @NoImpersonation()
  @Post()
  add(@Body() dto: AddStaffDto) {
    return this.staff.add(dto);
  }

  @NoImpersonation()
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.staff.remove(id);
  }
}
