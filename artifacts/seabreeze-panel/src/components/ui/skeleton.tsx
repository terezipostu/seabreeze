import { cn } from '@/lib/utils';

function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('animate-pulse rounded-md bg-primary/10', className)}
      {...props}
    />
  );
}

export function SkeletonBlock({ className = "" }: { className?: string }) {
  return <Skeleton className={cn("bg-[#e6edf6]", className)} />;
}

export { Skeleton };
