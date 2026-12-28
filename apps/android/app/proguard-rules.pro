# 保留 kotlinx.serialization 生成的序列化器与 Retrofit 接口泛型签名。
-keepattributes *Annotation*, InnerClasses, Signature, Exceptions
-keepclassmembers class com.yd.githubprofiles.data.model.** {
  *** Companion;
}
-keepclasseswithmembers class com.yd.githubprofiles.data.model.** {
  kotlinx.serialization.KSerializer serializer(...);
}
