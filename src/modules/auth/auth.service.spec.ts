import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';

const mockVerifyIdToken = jest.fn();

jest.mock('google-auth-library', () => ({
  OAuth2Client: jest.fn().mockImplementation(() => ({
    verifyIdToken: mockVerifyIdToken,
  })),
}));

describe('AuthService Google Login', () => {
  let service: AuthService;

  const mockPrisma = {
    user: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
  };

  const mockJwt = {
    sign: jest.fn().mockReturnValue('test-access-token'),
  };

  const mockOtp = {
    send: jest.fn(),
    verify: jest.fn(),
  };

  const mockConfig = {
    get: jest.fn().mockReturnValue('test-google-client-id'),
  };

  const seller = {
    id: 'seller-123',
    email: 'seller@example.com',
    role: 'OWNER',
    fullName: 'Test Seller',
    username: 'testseller',
    googleSubject: 'google-sub-123',
  };

  const validPayload = {
    sub: 'google-sub-123',
    email: 'seller@example.com',
    email_verified: true,
  };

  beforeEach(() => {
    jest.clearAllMocks();

    mockConfig.get.mockReturnValue('test-google-client-id');

    service = new AuthService(
      mockPrisma as any,
      mockJwt as any,
      mockOtp as any,
      mockConfig as any,
    );
  });

  it('should login a linked seller successfully', async () => {
    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => validPayload,
    });

    mockPrisma.user.findUnique.mockResolvedValue(seller);

    const result = await service.googleLogin({
      idToken: 'valid-google-token',
    });

    expect(result.accessToken).toBe('test-access-token');
    expect(result.user.id).toBe(seller.id);

    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
      where: { googleSubject: validPayload.sub },
    });

    expect(mockJwt.sign).toHaveBeenCalled();
  });

  it('should reject an unlinked Google account', async () => {
    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => validPayload,
    });

    mockPrisma.user.findUnique.mockResolvedValue(null);

    await expect(
      service.googleLogin({ idToken: 'valid-google-token' }),
    ).rejects.toThrow(UnauthorizedException);

    expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
      where: { googleSubject: validPayload.sub },
    });

    expect(mockJwt.sign).not.toHaveBeenCalled();
  });

  it('should reject an invalid Google ID token', async () => {
    mockVerifyIdToken.mockRejectedValue(new Error('Invalid token'));

    await expect(
      service.googleLogin({ idToken: 'invalid-token' }),
    ).rejects.toThrow('توکن گوگل معتبر نیست');

    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('should reject an unverified Google email', async () => {
    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => ({
        ...validPayload,
        email_verified: false,
      }),
    });

    await expect(
      service.googleLogin({ idToken: 'unverified-token' }),
    ).rejects.toThrow(UnauthorizedException);

    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('should reject a Google account without a subject', async () => {
    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => ({
        email: 'seller@example.com',
        email_verified: true,
      }),
    });

    await expect(
      service.googleLogin({ idToken: 'missing-sub-token' }),
    ).rejects.toThrow(UnauthorizedException);

    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('should reject a linked account that is not an OWNER', async () => {
    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => validPayload,
    });

    mockPrisma.user.findUnique.mockResolvedValue({
      ...seller,
      role: 'SUPER_ADMIN',
    });

    await expect(
      service.googleLogin({ idToken: 'valid-google-token' }),
    ).rejects.toThrow(UnauthorizedException);

    expect(mockJwt.sign).not.toHaveBeenCalled();
  });

  it('should reject Google login when client ID is not configured', async () => {
    mockConfig.get.mockReturnValue(undefined);

    await expect(
      service.googleLogin({ idToken: 'some-token' }),
    ).rejects.toThrow(UnauthorizedException);

    expect(mockVerifyIdToken).not.toHaveBeenCalled();
    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
  });
});

describe('AuthService Google Link', () => {
  let service: AuthService;

  const mockPrisma = {
    user: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
  };

  const mockJwt = {
    sign: jest.fn().mockReturnValue('test-access-token'),
  };

  const mockOtp = {
    send: jest.fn().mockResolvedValue(undefined),
    verify: jest.fn().mockResolvedValue(undefined),
  };

  const mockConfig = {
    get: jest.fn().mockReturnValue('test-google-client-id'),
  };

  const seller = {
    id: 'seller-123',
    role: 'OWNER',
    phone: '09123456789',
    googleSubject: null,
  };

  const payload = {
    sub: 'google-sub-456',
    email: 'seller@example.com',
    email_verified: true,
  };

  const dto = {
    code: '123456',
    idToken: 'valid-google-token',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockOtp.send.mockResolvedValue(undefined);
    mockOtp.verify.mockResolvedValue(undefined);
    mockConfig.get.mockReturnValue('test-google-client-id');

    service = new AuthService(
      mockPrisma as any,
      mockJwt as any,
      mockOtp as any,
      mockConfig as any,
    );
  });

  it('should request a GOOGLE_LINK OTP for the registered phone', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(seller);

    const result = await service.googleLinkRequest(seller.id);

    expect(result.sent).toBe(true);
    expect(result.phoneHint).toBeDefined();
    expect(mockOtp.send).toHaveBeenCalledWith(
      seller.phone,
      'GOOGLE_LINK',
    );
  });

  it('should reject Google link request for non-OWNER accounts', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      ...seller,
      role: 'SUPER_ADMIN',
    });

    await expect(
      service.googleLinkRequest(seller.id),
    ).rejects.toThrow();

    expect(mockOtp.send).not.toHaveBeenCalled();
  });

  it('should reject a link request when Google is already connected', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      ...seller,
      googleSubject: 'existing-subject',
    });

    await expect(
      service.googleLinkRequest(seller.id),
    ).rejects.toThrow('یک حساب گوگل از قبل به حساب شما متصل است');

    expect(mockOtp.send).not.toHaveBeenCalled();
  });

  it('should reject a link request when phone is missing', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      ...seller,
      phone: null,
    });

    await expect(
      service.googleLinkRequest(seller.id),
    ).rejects.toThrow();

    expect(mockOtp.send).not.toHaveBeenCalled();
  });

  it('should link Google after valid token and OTP verification', async () => {
    mockPrisma.user.findUnique
      .mockResolvedValueOnce(seller)
      .mockResolvedValueOnce(null);

    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => payload,
    });

    mockPrisma.user.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.googleLinkVerify(seller.id, dto);

    expect(result).toEqual({ linked: true });

    expect(mockVerifyIdToken).toHaveBeenCalledWith({
      idToken: dto.idToken,
      audience: 'test-google-client-id',
    });

    expect(mockOtp.verify).toHaveBeenCalledWith(
      seller.phone,
      dto.code,
      'GOOGLE_LINK',
    );

    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith({
      where: {
        id: seller.id,
        role: 'OWNER',
        googleSubject: null,
      },
      data: {
        googleSubject: payload.sub,
      },
    });

    const updateData =
      mockPrisma.user.updateMany.mock.calls[0][0].data;

    expect(updateData).not.toHaveProperty('phone');
    expect(updateData).not.toHaveProperty('passwordHash');
    expect(updateData).not.toHaveProperty('email');
  });

  it('should reject a Google subject already linked to another account', async () => {
    mockPrisma.user.findUnique
      .mockResolvedValueOnce(seller)
      .mockResolvedValueOnce({ id: 'another-seller' });

    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => payload,
    });

    await expect(
      service.googleLinkVerify(seller.id, dto),
    ).rejects.toThrow(
      'این حساب گوگل قبلاً به یک حساب فروشنده متصل شده است',
    );

    expect(mockOtp.verify).not.toHaveBeenCalled();
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('should reject an incorrect OTP without updating the account', async () => {
    mockPrisma.user.findUnique
      .mockResolvedValueOnce(seller)
      .mockResolvedValueOnce(null);

    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => payload,
    });

    mockOtp.verify.mockRejectedValue(new Error('Invalid OTP'));

    await expect(
      service.googleLinkVerify(seller.id, dto),
    ).rejects.toThrow('Invalid OTP');

    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('should reject when the account was linked concurrently', async () => {
    mockPrisma.user.findUnique
      .mockResolvedValueOnce(seller)
      .mockResolvedValueOnce(null);

    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => payload,
    });

    mockPrisma.user.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.googleLinkVerify(seller.id, dto),
    ).rejects.toThrow('وضعیت حساب تغییر کرده است');

    expect(mockOtp.verify).toHaveBeenCalled();
  });

  it('should handle Prisma unique constraint conflicts', async () => {
    mockPrisma.user.findUnique
      .mockResolvedValueOnce(seller)
      .mockResolvedValueOnce(null);

    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => payload,
    });

    mockPrisma.user.updateMany.mockRejectedValue({
      code: 'P2002',
    });

    await expect(
      service.googleLinkVerify(seller.id, dto),
    ).rejects.toThrow(
      'این حساب گوگل قبلاً به حساب دیگری متصل شده است',
    );
  });

  it('should reject an unverified Google email during linking', async () => {
    mockPrisma.user.findUnique.mockResolvedValueOnce(seller);

    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => ({
        ...payload,
        email_verified: false,
      }),
    });

    await expect(
      service.googleLinkVerify(seller.id, dto),
    ).rejects.toThrow();

    expect(mockOtp.verify).not.toHaveBeenCalled();
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('should reject linking when Google client ID is missing', async () => {
    mockPrisma.user.findUnique.mockResolvedValueOnce(seller);
    mockConfig.get.mockReturnValue(undefined);

    await expect(
      service.googleLinkVerify(seller.id, dto),
    ).rejects.toThrow();

    expect(mockVerifyIdToken).not.toHaveBeenCalled();
    expect(mockOtp.verify).not.toHaveBeenCalled();
  });
});
