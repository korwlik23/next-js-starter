ALTER TABLE `users`
  ADD COLUMN `isPlatformOperator` BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE `subscriptions`
  ADD COLUMN `provider` VARCHAR(191) NOT NULL DEFAULT 'stripe',
  ADD COLUMN `graceEndsAt` DATETIME(3) NULL;

CREATE TABLE `invoice_counters` (
  `periodKey` VARCHAR(191) NOT NULL,
  `sequence` INTEGER NOT NULL,
  PRIMARY KEY (`periodKey`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `invoices` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `number` VARCHAR(191) NOT NULL,
  `provider` VARCHAR(191) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'open',
  `plan` VARCHAR(191) NOT NULL,
  `currency` VARCHAR(191) NOT NULL DEFAULT 'THB',
  `subtotal` INTEGER NOT NULL,
  `discount` INTEGER NOT NULL DEFAULT 0,
  `couponCode` VARCHAR(191) NULL,
  `total` INTEGER NOT NULL,
  `periodStart` DATETIME(3) NOT NULL,
  `periodEnd` DATETIME(3) NOT NULL,
  `stripeInvoiceId` VARCHAR(191) NULL,
  `paidAt` DATETIME(3) NULL,
  `openManualKey` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `invoices_number_key` (`number`),
  UNIQUE KEY `invoices_stripeInvoiceId_key` (`stripeInvoiceId`),
  UNIQUE KEY `invoices_openManualKey_key` (`openManualKey`),
  KEY `invoices_tenantId_createdAt_idx` (`tenantId`, `createdAt`),
  CONSTRAINT `invoices_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `manual_payments` (
  `id` VARCHAR(191) NOT NULL,
  `tenantId` VARCHAR(191) NOT NULL,
  `invoiceId` VARCHAR(191) NOT NULL,
  `method` VARCHAR(191) NOT NULL DEFAULT 'promptpay',
  `amount` INTEGER NOT NULL,
  `slipFileId` VARCHAR(191) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'pending',
  `submittedById` VARCHAR(191) NOT NULL,
  `reviewedById` VARCHAR(191) NULL,
  `reviewedAt` DATETIME(3) NULL,
  `rejectReason` VARCHAR(500) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `manual_payments_invoiceId_key` (`invoiceId`),
  UNIQUE KEY `manual_payments_slipFileId_key` (`slipFileId`),
  KEY `manual_payments_status_createdAt_idx` (`status`, `createdAt`),
  CONSTRAINT `manual_payments_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `manual_payments_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `invoices` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `manual_payments_slipFileId_fkey` FOREIGN KEY (`slipFileId`) REFERENCES `uploaded_files` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `manual_payments_submittedById_fkey` FOREIGN KEY (`submittedById`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `manual_payments_reviewedById_fkey` FOREIGN KEY (`reviewedById`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
