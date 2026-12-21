/** POST /notifications/push/subscriptions: lo que da `PushSubscription.toJSON()`. */
export interface SavePushSubscriptionRequest {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
}

/** DELETE /notifications/push/subscriptions */
export interface DeletePushSubscriptionRequest {
  endpoint: string;
}
