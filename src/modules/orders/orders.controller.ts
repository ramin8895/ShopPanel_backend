import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  HttpCode,
  Query,
  UseGuards,
} from '@nestjs/common';
import { OrdersService } from './orders.service';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { IsEnum, IsOptional, IsString, MaxLength, IsIn } from 'class-validator';
import { SHIPPING_CARRIERS, ShippingCarrier } from '../../common/utils/shipment';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';

class UpdateOrderStatusDto {
  @IsEnum(['PENDING', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'])
  status: string;
}

class UpdateOrderDto {
  @IsOptional()
  @IsEnum(['PENDING', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'])
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  trackingCode?: string;

  @IsOptional()
  @IsIn(SHIPPING_CARRIERS)
  shippingCarrier?: ShippingCarrier;
}

class RejectCardDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

@UseGuards(TenantOwnershipGuard)
@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get()
  findAll(@Query('status') status?: string, @Query('custom') custom?: string) {
    return this.ordersService.findAll(status, custom);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.ordersService.findOne(id);
  }

  @Patch(':id/status')
  updateStatus(@Param('id') id: string, @Body() dto: UpdateOrderStatusDto) {
    return this.ordersService.updateStatus(id, dto.status);
  }

  /** کارت‌به‌کارت: تأیید واریز */
  @Post(':id/card-payment/confirm')
  @HttpCode(200)
  confirmCard(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ordersService.confirmCardPayment(id, { userId: user?.userId, email: user?.email, role: user?.role });
  }

  /** کارت‌به‌کارت: رد واریز (با دلیل اختیاری که برای مشتری پیامک می‌شود) */
  @Post(':id/card-payment/reject')
  @HttpCode(200)
  rejectCard(@Param('id') id: string, @Body() dto: RejectCardDto, @CurrentUser() user: AuthUser) {
    return this.ordersService.rejectCardPayment(id, dto.reason, {
      userId: user?.userId,
      email: user?.email,
      role: user?.role,
    });
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateOrderDto) {
    return this.ordersService.update(id, dto);
  }
}
