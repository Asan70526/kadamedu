import Image from 'next/image';

type BrandLogoProps = {
  size?: number;
  className?: string;
  priority?: boolean;
};

export function BrandLogo({ size = 40, className = '', priority = false }: BrandLogoProps) {
  return (
    <Image
      src="/logo.png"
      alt="KADAMEDU"
      width={size}
      height={size}
      priority={priority}
      className={`rounded-xl object-cover ${className}`.trim()}
    />
  );
}
