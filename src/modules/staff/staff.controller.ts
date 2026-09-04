import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { StaffService } from './staff.service';
import { TenantOwnerGuard } from '../../common/guards/tenant-owner.guard';
import { NoImpersonation } from '../../common/decorators/auth.decorators';

class AddStaffDto {
  @IsEmail()
  email: string;

  @IsOptional() @IsString() @MinLength(6) password?: string;
  @IsOptional() @IsString() fullName?: string;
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
