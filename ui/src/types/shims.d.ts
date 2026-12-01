declare module '@/components/ui/*' {
  const component: any;
  export default component;
  export const Card: any;
  export const CardHeader: any;
  export const CardTitle: any;
  export const CardDescription: any;
  export const CardContent: any;
  export const CardFooter: any;
  export const Button: any;
  export const Input: any;
  export const Label: any;
  export const Select: any;
  export const SelectTrigger: any;
  export const SelectValue: any;
  export const SelectContent: any;
  export const SelectItem: any;
  export const Badge: any;
  export const Alert: any;
  export const AlertTitle: any;
  export const AlertDescription: any;
  export const Tabs: any;
  export const TabsList: any;
  export const TabsTrigger: any;
  export const TabsContent: any;
  export const Progress: any;
}

declare module '@/lib/types' {
  export const AssetClass: any;
  export type AssetClass = any;
  export const AssetType: any;
  export type AssetType = any;
  export type AssetHolding = any;
  export type DeploymentOptions = any;
  export type Portfolio = any;
  export type Balance = any;
  export type AssetInfo = any;
  export type DividendDistribution = any;
  export type KYCStatus = any;
  export const VerificationLevel: any;
  export type VerificationLevel = any;
  export type ComplianceRule = any;
  export type TransferLimits = any;
  export type Order = any;
  export type Trade = any;
  export type OrderBook = any;
  export type OrderType = any;
  export type RWASDKConfig = any;
}

declare module '@/lib/sdk' {
  export const StellarRWASDK: any;
  export type StellarRWASDK = any;
  export const Address: any;
  export type Address = any;
  export const ComplianceClient: any;
  export const MarketClient: any;
  export const SecondaryMarketClient: any;
  export default StellarRWASDK;
}
