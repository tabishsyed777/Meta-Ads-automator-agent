declare module 'facebook-nodejs-business-sdk' {
  export class FacebookAdsApi { static init(token: string): FacebookAdsApi }
  export class AdAccount { constructor(id: string); [key: string]: any }
  export class Campaign extends AdAccount {}
  export class AdSet extends AdAccount {}
  export class Ad extends AdAccount {}
  export class AdCreative extends AdAccount {}
}
