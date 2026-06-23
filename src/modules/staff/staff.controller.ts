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

  @Post()
  add(@Body() dto: AddStaffDto) {
    return this.staff.add(dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.staff.remove(id);
  }
}
