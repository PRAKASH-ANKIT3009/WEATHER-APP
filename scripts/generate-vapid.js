import webpush from 'web-push';

const keys = webpush.generateVAPIDKeys();
console.log('Add these lines to your .env file. Keep the private key secret:');
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
