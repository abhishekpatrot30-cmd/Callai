"use client";

import React, { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import ContactFormModal, { ContactFormData } from "./ContactFormModal";
import DeviceContactImportModal from "./DeviceContactImportModal";
import ContactPermissionModal, { getContactPermissionAckKey } from "./ContactPermissionModal";

interface QuickAddContactModalProps {
  isOpen: boolean;
  onClose: () => void;
  onContactAdded: () => void;
  initialData?: ContactFormData | null;
}

export default function QuickAddContactModal({
  isOpen,
  onClose,
  onContactAdded,
  initialData,
}: QuickAddContactModalProps) {
  const { user } = useAuth();
  const [isShareListOpen, setIsShareListOpen] = useState(false);
  const [isPermOpen, setIsPermOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<"single" | "share" | null>(null);

  const needsPermissionAck = () => {
    if (typeof window === "undefined") return false;
    const acked = localStorage.getItem(getContactPermissionAckKey(user?.id)) === "granted";
    return !acked || !user?.allow_profile_sharing;
  };

  const handleOpenShareList = () => {
    if (needsPermissionAck()) {
      setPendingAction("share");
      setIsPermOpen(true);
      return;
    }
    setIsShareListOpen(true);
  };

  return (
    <>
      <ContactFormModal
        isOpen={isOpen}
        onClose={onClose}
        onSaveSuccess={() => {
          onContactAdded();
        }}
        initialData={initialData}
        onOpenShareList={handleOpenShareList}
      />

      <DeviceContactImportModal
        isOpen={isShareListOpen}
        onClose={() => setIsShareListOpen(false)}
        onImportComplete={() => {
          setIsShareListOpen(false);
          onContactAdded();
        }}
      />

      <ContactPermissionModal
        isOpen={isPermOpen}
        onClose={() => {
          setIsPermOpen(false);
          setPendingAction(null);
        }}
        onApproved={() => {
          const next = pendingAction;
          setPendingAction(null);
          if (next === "share") {
            setIsShareListOpen(true);
          }
        }}
      />
    </>
  );
}
