import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class RefreshTokenDTO {
    @IsString()
    @MinLength(16)
    @MaxLength(200)
    refreshToken: string;
}

/** Logout never fails: a client without a refresh token just has nothing to end. */
export class LogoutDTO {
    @IsOptional()
    @IsString()
    @MaxLength(200)
    refreshToken?: string;
}
