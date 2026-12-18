import { Body, Controller, Get, HttpCode, Post, Request, UseGuards, Response } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { AuthService } from './auth.service';
import { RequestCodeDTO, SignUpDTO } from './dtos/signUp.dto';
import { LogoutDTO, RefreshTokenDTO } from './dtos/refreshToken.dto';
import { TokenService } from './services/token.service';

function filterPublicField(user) {
    return  {
        avatar: user.avatar,
        name: user.name,
        slEmail: user.slEmail,
        _id: user._id
    }
} 

@Controller('api/auth')
export class AuthController {
    constructor(
        private readonly authService: AuthService,
        private readonly tokenService: TokenService
    ) {}

    /**
     * Every login answers the same way: a short-lived access token, a refresh
     * token that keeps the session going, and when the session ends.
     */
    private async loginResponse(user) {
        const tokens = await this.tokenService.issue(user._id);
        return {
            ...tokens,
            user: filterPublicField(user)
        }
    }

    @Post('facebook')
    @UseGuards(AuthGuard("facebook"))
    async oauthFacebook(@Request() req): Promise<any> {
        return this.loginResponse(req.user);
    }

    @Post('google')
    @UseGuards(AuthGuard("google"))
    async oauthGoogle(@Request() req): Promise<any> {
        return this.loginResponse(req.user);
    }

    @Post('local')
    @UseGuards(AuthGuard("local"))
    async localLogin(@Request() req): Promise<any> {
        return this.loginResponse(req.user);
    }

    /** Trades a refresh token for a new pair. The old refresh token stops working. */
    @Post('refresh')
    @HttpCode(200)
    async refresh(@Body() body: RefreshTokenDTO): Promise<any> {
        const { user, ...tokens } = await this.tokenService.rotate(body.refreshToken);
        return {
            ...tokens,
            user: filterPublicField(user)
        }
    }

    /** Ends the session on the server, so a copied refresh token is useless. */
    @Post('logout')
    @HttpCode(200)
    async logout(@Body() body: LogoutDTO): Promise<any> {
        await this.tokenService.revoke(body.refreshToken);
        return;
    }

    @Post('code')
    async getCertifyCode(@Body() body: RequestCodeDTO): Promise<any> {
        await this.authService.generateCertifyCode(body.email);
        return;
    }

    @Post('sign-up')
    async localSignUp(@Body() body: SignUpDTO): Promise<any> {
        await this.authService.signUp(body);
        return;
    }

    @Get('is-logged-in')
    @UseGuards(AuthGuard("jwt"))
    async checkIsUserLoggedIn(@Request() req, @Response() res): Promise<any> {
        const userInfo = filterPublicField(req.user);
        const userString = Buffer.from(JSON.stringify(userInfo)).toString('base64');
        return res.set({ 'X-User-Info': userString }).json({ isLoggedIn: true });
    }
}
