"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import {
  PhoneCall,
  Lock,
  Mail,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Phone,
  KeyRound,
  ArrowLeft,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

type OtpChannel = "google" | "phone" | null;

export default function LoginPage() {
  const router = useRouter();
  const { login } = useAuth();

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Real OTP verification login state (Google Account Email OTP / Phone SMS OTP)
  const [otpChannel, setOtpChannel] = useState<OtpChannel>(null);
  const [otpIdentifier, setOtpIdentifier] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [maskedTarget, setMaskedTarget] = useState<string | null>(null);
  const [unregisteredRegisterUrl, setUnregisteredRegisterUrl] = useState<string | null>(null);
  const googleClientId = (process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || "").trim();
  const googleButtonRef = useRef<HTMLDivElement | null>(null);

  const completeLoginSuccess = (data: any) => {
    login(data.access_token, data.user, data.refresh_token);
    if (!data.user.onboarding_completed) {
      router.push("/onboarding");
    } else {
      router.push("/dashboard");
    }
  };

  useEffect(() => {
    if (!googleClientId || typeof window === "undefined") return;
    let cancelled = false;
    const initGoogle = () => {
      const g = (window as any)?.google?.accounts?.id;
      if (!g || !googleButtonRef.current || cancelled) return;
      g.initialize({
        client_id: googleClientId,
        callback: async (response: { credential?: string }) => {
          if (!response?.credential) return;
          setIsLoading(true);
          setErrorMessage(null);
          try {
            const data = await api.googleOAuthLogin({
              credential: response.credential,
              remember_me: rememberMe,
            });
            completeLoginSuccess(data);
          } catch (err: any) {
            setErrorMessage(err?.message || "Google Sign-In failed. Please try again.");
          } finally {
            setIsLoading(false);
          }
        },
      });
      googleButtonRef.current.innerHTML = "";
      g.renderButton(googleButtonRef.current, {
        theme: "outline",
        size: "large",
        width: 320,
        text: "continue_with",
      });
    };

    if ((window as any)?.google?.accounts?.id) {
      initGoogle();
      return () => {
        cancelled = true;
      };
    }

    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = initGoogle;
    document.head.appendChild(script);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [googleClientId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const data = await api.login({
        identifier: identifier.trim(),
        password,
        remember_me: rememberMe,
      });
      completeLoginSuccess(data);
    } catch (err: any) {
      setErrorMessage(err.message || "Invalid credentials. Please verify your email or phone and password.");
    } finally {
      setIsLoading(false);
    }
  };

  const openOtpChannel = (channel: "google" | "phone") => {
    setOtpChannel(channel);
    setOtpIdentifier(channel === "google" && identifier.includes("@") ? identifier.trim() : channel === "phone" && !identifier.includes("@") ? identifier.trim() : "");
    setOtpCode("");
    setOtpSent(false);
    setMaskedTarget(null);
    setUnregisteredRegisterUrl(null);
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const dispatchOtpCode = async () => {
    if (!otpChannel) return;
    setIsLoading(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    setUnregisteredRegisterUrl(null);

    try {
      const res = await api.requestOtpLogin({
        channel: otpChannel,
        identifier: otpIdentifier.trim(),
      });
      setOtpSent(true);
      setMaskedTarget(res.masked_target || otpIdentifier.trim());
      setSuccessMessage(
        res?.message ||
          `We dispatched a 6-digit verification code to ${res?.masked_target || otpIdentifier.trim()}.`
      );
    } catch (err: any) {
      if (!otpSent) {
        setOtpSent(false);
      }
      if (err?.status === 404) {
        const paramKey = otpChannel === "google" ? "email" : "phone";
        setUnregisteredRegisterUrl(`/register?${paramKey}=${encodeURIComponent(otpIdentifier.trim())}`);
      }
      setErrorMessage(err.message || "Could not send sign-in code. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    await dispatchOtpCode();
  };

  const handleVerifyOtpLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpChannel) return;
    setIsLoading(true);
    setErrorMessage(null);

    try {
      const data = await api.verifyOtpLogin({
        channel: otpChannel,
        identifier: otpIdentifier.trim(),
        code: otpCode.trim(),
        remember_me: rememberMe,
      });
      completeLoginSuccess(data);
    } catch (err: any) {
      setErrorMessage(err.message || "Invalid or expired OTP code. Verification failed.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center py-10 px-4">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="glass-card max-w-md w-full p-6 sm:p-8 border border-slate-200 dark:border-slate-800 shadow-glow relative"
      >
        <div className="text-center mb-6">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-brand-600 via-indigo-600 to-blue-500 text-white flex items-center justify-center mx-auto mb-3 shadow-glow">
            <PhoneCall className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Ai-personalcallassistant
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {otpChannel === "google"
              ? "Sign in with a verification OTP sent to your email"
              : otpChannel === "phone"
              ? "Sign in with a verification OTP sent to your mobile number"
              : "Login with password or verify via Email / Phone OTP"}
          </p>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mb-4 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/50 text-rose-800 dark:text-rose-300 text-xs flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <p>{errorMessage}</p>
              {unregisteredRegisterUrl && (
                <Link
                  href={unregisteredRegisterUrl}
                  className="inline-flex items-center gap-1 font-bold underline text-brand-700 dark:text-brand-300"
                >
                  <span>Create account with this {otpChannel === "google" ? "Google email" : "phone number"}</span>
                  <ArrowRight className="w-3 h-3" />
                </Link>
              )}
            </div>
          </div>
        )}

        {successMessage && (
          <div
            role="status"
            className="mb-4 p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-300 text-xs flex items-start gap-2.5"
          >
            <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>{successMessage}</span>
          </div>
        )}

        {otpChannel === null ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="identifier"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Email Address or Mobile Number
              </label>
              <div className="relative">
                {identifier.includes("@") ? (
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                ) : (
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                )}
                <input
                  id="identifier"
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="you@example.com or +919876543210"
                  className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div className="flex items-center justify-between mt-1">
                <p className="text-[11px] text-slate-400">Accepts any email or 10-digit / +91 mobile number</p>
                <button
                  type="button"
                  onClick={() => openOtpChannel(identifier.includes("@") ? "google" : "phone")}
                  className="text-[11px] font-semibold text-brand-600 dark:text-brand-400 hover:underline"
                >
                  Login with OTP instead →
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="password"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Password
                </label>
                <Link
                  href="/forgot-password"
                  className="text-xs font-medium text-brand-600 dark:text-brand-400 hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-9 pr-10 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500 cursor-pointer"
                />
                <span className="text-xs text-slate-600 dark:text-slate-400">Remember me for 30 days</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-3 rounded-xl text-sm font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow transition-all duration-200 disabled:opacity-50 flex items-center justify-center gap-2 focus-visible:ring-2 focus-visible:ring-brand-500 outline-none"
            >
              {isLoading ? (
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Signing In...</span>
                </div>
              ) : (
                <>
                  <span>Sign In to Ai-personalcallassistant</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => {
                setOtpChannel(null);
                setErrorMessage(null);
                setSuccessMessage(null);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-brand-600"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to password login</span>
            </button>

            <form onSubmit={otpSent ? handleVerifyOtpLogin : handleRequestOtp} className="space-y-4">
              <div>
                <label
                  htmlFor="otp-identifier"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  {otpChannel === "google" ? "Registered Email Address (Gmail / Google / Any)" : "Registered Phone Number"}
                </label>
                <div className="relative">
                  {otpChannel === "google" ? (
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  ) : (
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  )}
                  <input
                    id="otp-identifier"
                    type={otpChannel === "google" ? "email" : "tel"}
                    required
                    disabled={otpSent}
                    value={otpIdentifier}
                    onChange={(e) => setOtpIdentifier(e.target.value)}
                    placeholder={otpChannel === "google" ? "yourname@gmail.com" : "+919876543210"}
                    className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-sm text-slate-900 dark:text-white disabled:opacity-70 focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                </div>
              </div>

              {otpSent && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="otp-code"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      Enter 6-Digit Code ({maskedTarget})
                    </label>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={dispatchOtpCode}
                        className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline disabled:opacity-50"
                      >
                        Resend Code
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOtpSent(false);
                          setOtpCode("");
                          setErrorMessage(null);
                          setSuccessMessage(null);
                        }}
                        className="text-[11px] font-semibold text-brand-600 hover:underline"
                      >
                        Change
                      </button>
                    </div>
                  </div>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <input
                      id="otp-code"
                      type="text"
                      inputMode="numeric"
                      pattern="\d{6,12}"
                      required
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                      placeholder="Enter 6-digit code"
                      className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-sm tracking-widest font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3 rounded-xl text-sm font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow transition-all duration-200 disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {isLoading ? (
                  <span>{otpSent ? "Signing In..." : "Sending Code..."}</span>
                ) : (
                  <>
                    <span>{otpSent ? "Sign In" : "Send Code"}</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          </div>
        )}

        {/* Login Card Footer: Quick Sign-In Options */}
        <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <p className="text-center text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Or Sign In Quickly With
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => openOtpChannel("google")}
              className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-semibold transition-all ${
                otpChannel === "google"
                  ? "border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300"
                  : "border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 hover:border-brand-400"
              }`}
            >
              <Mail className="w-4 h-4 text-rose-500 shrink-0" />
              <span>Login with Email OTP</span>
            </button>

            <button
              type="button"
              onClick={() => openOtpChannel("phone")}
              className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-semibold transition-all ${
                otpChannel === "phone"
                  ? "border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300"
                  : "border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 hover:border-brand-400"
              }`}
            >
              <Phone className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Login with Phone OTP</span>
            </button>
          </div>

          {googleClientId && (
            <div className="pt-2 flex justify-center">
              <div ref={googleButtonRef} />
            </div>
          )}
        </div>

        <p className="text-center text-xs text-slate-500 dark:text-slate-400 mt-5">
          Don&apos;t have an account?{" "}
          <Link href="/register" className="font-semibold text-brand-600 dark:text-brand-400 hover:underline">
            Register here
          </Link>
        </p>
      </motion.div>
    </div>
  );
}
